import type { NextAuthConfig } from "next-auth";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";

import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { clientIdentity } from "@/lib/client-identity";

/**
 * Auth.js v5 configuration (PLAN §6.1).
 *
 * Sessions: JWT cookie (the ONLY strategy Auth.js supports for
 * credentials-only apps - verified in @auth/core assert.js) + a UserSession
 * registry row in MariaDB. The jwt callback validates that row on every
 * session read, which is what makes admin-killed sessions, logout-all,
 * idle timeout and admin-set lifetime enforceable.
 */

const CACHE_MS = 60_000;
let settingsCache: { value: Settings; at: number } | null = null;
type Settings = {
  sessionLifetimeHours: number;
  sessionIdleTimeoutMinutes: number;
  lockoutAttempts: number;
};

async function getSettings(): Promise<Settings> {
  if (settingsCache && Date.now() - settingsCache.at < CACHE_MS) return settingsCache.value;
  const row = await prisma.appSetting.findUnique({ where: { id: "singleton" } });
  const value: Settings = {
    sessionLifetimeHours: row?.sessionLifetimeHours ?? 12,
    sessionIdleTimeoutMinutes: row?.sessionIdleTimeoutMinutes ?? 480,
    lockoutAttempts: row?.lockoutAttempts ?? 5,
  };
  settingsCache = { value, at: Date.now() };
  return value;
}

export const config: NextAuthConfig = {
  trustHost: true,
  session: {
    strategy: "jwt",
    // Cookie lifetime; the UserSession row's expiresAt (set from AppSetting
    // at login) is authoritative and checked on every request.
    maxAge: 12 * 60 * 60,
  },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      id: "credentials",
      credentials: {
        identifier: { label: "Email or phone", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const identifier = String(credentials?.identifier ?? "").trim();
        const password = String(credentials?.password ?? "");
        if (!identifier || !password) return null;

        // `rateKey` is what the limiter counts under, and every auth audit row
        // below writes the SAME value - if they differed, the count and the
        // rows it counts would drift apart. `origin` is the display address
        // recorded on the session row.
        const { rateKey, ip: origin } = clientIdentity(request.headers, identifier);
        const settings = await getSettings();

        // Rate limit: >10 failed logins per key in the last minute (uses the
        // [ip, createdAt] audit index). Cheap + needs no Redis. The key is
        // trusted-proxy aware - see client-identity.ts.
        const recentFailures = await prisma.auditLog.count({
          where: {
            action: "login_failed",
            ip: rateKey,
            createdAt: { gte: new Date(Date.now() - 60_000) },
          },
        });
        if (recentFailures >= 10) {
          await recordAudit({
            action: "login_rate_limited",
            entity: "auth",
            ip: rateKey,
            after: { identifier },
          });
          return null;
        }

        const user = await prisma.user.findFirst({
          where: {
            OR: [{ email: identifier }, { phone: identifier }],
            deletedAt: null,
          },
        });

        if (!user || !user.isActive) {
          await recordAudit({
            action: "login_failed",
            entity: "auth",
            ip: rateKey,
            after: { identifier, reason: "not_found_or_inactive" },
          });
          return null;
        }

        if (user.lockedUntil && user.lockedUntil > new Date()) {
          await recordAudit({
            action: "login_locked",
            entity: "user",
            accountId: user.id,
            ip: rateKey,
          });
          return null;
        }

        const ok = await bcrypt.compare(password, user.passwordHash);
        if (!ok) {
          const failed = user.failedLoginCount + 1;
          const lock =
            failed >= settings.lockoutAttempts
              ? new Date(Date.now() + 15 * 60_000) // 15 min lock after N failures
              : null;
          await prisma.user.update({
            where: { id: user.id },
            data: { failedLoginCount: failed, ...(lock ? { lockedUntil: lock } : {}) },
          });
          await recordAudit({
            action: "login_failed",
            entity: "user",
            accountId: user.id,
            ip: rateKey,
            after: { failed, locked: lock !== null },
          });
          return null;
        }

        // Success: reset counters, create the session registry row.
        const lifetimeMs = settings.sessionLifetimeHours * 3600_000;
        const session = await prisma.userSession.create({
          data: {
            userId: user.id,
            expiresAt: new Date(Date.now() + lifetimeMs),
            ip: origin,
            userAgent: request.headers.get("user-agent")?.slice(0, 511) ?? null,
          },
        });
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: null,
            lastLoginAt: new Date(),
          },
        });
        await recordAudit({
          action: "login_success",
          entity: "user",
          accountId: user.id,
          ip: rateKey,
          after: { sessionId: session.id },
        });

        // Extra fields ride on the user object into the jwt callback (signIn
        // trigger) and are folded into the token there.
        return {
          id: user.id,
          name: user.name,
          email: user.email ?? undefined,
          locale: user.locale,
          sessionVersion: user.sessionVersion,
          sessionId: session.id,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      // First sign-in: fold session registry pointers into the token.
      if (trigger === "signIn" && user) {
        const u = user as typeof user & {
          locale?: string;
          sessionVersion?: number;
          sessionId?: string;
        };
        token.uid = u.id;
        token.locale = u.locale ?? "bn";
        token.sv = u.sessionVersion ?? 0;
        token.sid = u.sessionId ?? "";
        return token;
      }

      // Every later session read: validate the registry row (revocation,
      // expiry, idle timeout, sessionVersion bump) - return null to kill it.
      if (!token.sid || typeof token.uid !== "string") return null;

      const row = await prisma.userSession.findUnique({
        where: { id: token.sid },
        include: {
          user: {
            select: { sessionVersion: true, isActive: true, deletedAt: true, locale: true },
          },
        },
      });
      const now = new Date();
      if (
        !row ||
        row.revokedAt ||
        row.expiresAt < now ||
        !row.user.isActive ||
        row.user.deletedAt ||
        row.user.sessionVersion !== token.sv
      ) {
        if (row && !row.revokedAt && (row.expiresAt < now || row.user.sessionVersion !== token.sv)) {
          // Self-revoke rows that expired or were version-bumped, so the
          // registry reflects reality (admin sees them as dead).
          await prisma.userSession.update({
            where: { id: row.id },
            data: { revokedAt: now, revokedBy: "system" },
          }).catch(() => undefined);
        }
        return null;
      }

      const idleMs = (await getSettings()).sessionIdleTimeoutMinutes * 60_000;
      if (now.getTime() - row.lastSeenAt.getTime() > idleMs) {
        await prisma.userSession.update({
          where: { id: row.id },
          data: { revokedAt: now, revokedBy: "idle-timeout" },
        });
        return null;
      }

      // Throttled heartbeat: at most one write per minute per session.
      if (now.getTime() - row.lastSeenAt.getTime() > 60_000) {
        await prisma.userSession
          .update({ where: { id: row.id }, data: { lastSeenAt: now } })
          .catch(() => undefined);
      }

      token.locale = row.user.locale;
      return token;
    },

    async session({ session, token }) {
      if (typeof token.uid === "string") {
        session.user.id = token.uid;
        session.user.locale = typeof token.locale === "string" ? token.locale : "bn";
        session.user.sessionId = typeof token.sid === "string" ? token.sid : "";
      }
      return session;
    },
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(config);

/**
 * The credential verifier behind the login form, exposed so service tests can
 * drive the lockout, rate-limit and session-registry paths directly instead
 * of making them go through Auth.js's HTTP layer.
 *
 * Auth.js's `Credentials()` ships a stub `authorize` and keeps the real one on
 * `options`, hence the two-step lookup - both shapes are handled so a future
 * Auth.js upgrade cannot silently degrade this into a function that always
 * returns null (the tests would catch that, but a clear error is better).
 */
export async function authorizeCredentials(
  credentials: Record<string, string | undefined> | undefined,
  request: Request,
): Promise<unknown> {
  const provider = config.providers[0] as
    | {
        authorize?: (c: unknown, r: Request) => unknown;
        options?: { authorize?: (c: unknown, r: Request) => unknown };
      }
    | undefined;
  const fn = provider?.options?.authorize ?? provider?.authorize;
  if (typeof fn !== "function") throw new Error("credentials provider has no authorize()");
  return fn(credentials, request);
}
