import bcrypt from "bcryptjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/db";
import { authorizeCredentials } from "@/lib/auth";

import { seedFixtures } from "../../test/service-fixtures";

// vitest.setup.ts mocks @/lib/auth for the ACTION suites (they need a fake
// session). This file tests the real credential verifier, so cancel that mock
// for here only - the HTTP glue is what is faked, never this logic.
vi.unmock("@/lib/auth");

/**
 * Credential verification (PLAN M1 / §6.1): rate limit, lockout, and the
 * session-registry row that makes admin-kill and logout-all possible.
 *
 * These are the security-critical paths behind the login form, run against
 * the real database with only Auth.js's HTTP layer bypassed.
 *
 * Account-per-purpose matters here: failed logins are APPEND-ONLY (audit_log
 * rejects DELETE), and the limiter counts them per key within a minute. One
 * shared account would accumulate enough rows to rate-limit itself on a
 * second run of the suite. Emails are unique per run, so each run starts
 * with a clean key.
 */

const RUN = Date.now().toString(36);
const PASSWORD = "correct-horse-battery";

/** Unique per run so the rate-limit test cannot poison a later run. */
const RATE_ID = `rate-${RUN}@test.local`;

let seq = 0;

function account(tag: string) {
  // Unique per account AND per run: User.phone is unique, and three accounts
  // created in the same millisecond would otherwise collide.
  const phone = `017${String(Date.now()).slice(-8)}${String(seq++).padStart(2, "0")}`;
  return {
    id: `svc-auth-${RUN}-${tag}`,
    email: `svc-auth-${RUN}-${tag}@grameenbiri.local`,
    phone,
    password: PASSWORD,
  };
}

const ACTIVE = account("active");
const LOCKED = account("locked");
const DEACTIVATED = account("deactivated");

const req = (headers: Record<string, string> = {}) =>
  ({ headers: new Headers(headers) }) as unknown as Request;

const attempt = (identifier: string, password: string, headers?: Record<string, string>) =>
  authorizeCredentials({ identifier, password }, req(headers));

async function makeUser(a: ReturnType<typeof account>): Promise<void> {
  await prisma.user.upsert({
    where: { id: a.id },
    update: { email: a.email, phone: a.phone, isActive: true, deletedAt: null },
    create: {
      id: a.id,
      email: a.email,
      phone: a.phone,
      name: `Auth ${a.id}`,
      passwordHash: await bcrypt.hash(a.password, 10),
      locale: "bn",
    },
  });
}

beforeAll(async () => {
  await seedFixtures();
  for (const a of [ACTIVE, LOCKED, DEACTIVATED]) await makeUser(a);
});

beforeEach(async () => {
  for (const a of [ACTIVE, LOCKED, DEACTIVATED]) {
    await prisma.user.update({
      where: { id: a.id },
      data: {
        passwordHash: await bcrypt.hash(a.password, 10),
        failedLoginCount: 0,
        lockedUntil: null,
        isActive: true,
        deletedAt: null,
      },
    });
    await prisma.userSession.deleteMany({ where: { userId: a.id } });
  }
});

afterAll(async () => {
  for (const a of [ACTIVE, LOCKED, DEACTIVATED]) {
    await prisma.userSession.deleteMany({ where: { userId: a.id } });
  }
});

const failuresFor = (identifier: string) =>
  prisma.auditLog.count({
    where: { action: "login_failed", ip: `account:${identifier.toLowerCase()}` },
  });

describe("input validation", () => {
  it("rejects a missing identifier or password without auditing anything", async () => {
    expect(await authorizeCredentials(undefined, req())).toBeNull();
    expect(await authorizeCredentials({}, req())).toBeNull();
    expect(await attempt(ACTIVE.email, "")).toBeNull();
    expect(await failuresFor(ACTIVE.email)).toBe(0);
  });
});

describe("unknown and inactive accounts", () => {
  it("rejects an unknown account and records why", async () => {
    expect(await attempt(`nobody-${RUN}@nowhere.local`, PASSWORD)).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "login_failed", ip: `account:nobody-${RUN}@nowhere.local` },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ reason: "not_found_or_inactive" });
  });

  it("rejects a deactivated account", async () => {
    await prisma.user.update({ where: { id: DEACTIVATED.id }, data: { isActive: false } });
    expect(await attempt(DEACTIVATED.email, PASSWORD)).toBeNull();
    await prisma.user.update({ where: { id: DEACTIVATED.id }, data: { isActive: true } });
  });
});

describe("wrong password -> lockout", () => {
  it("increments the counter, then locks and refuses the correct password", async () => {
    // Two failures: still under the threshold, so the account is usable.
    expect(await attempt(LOCKED.email, "wrong")).toBeNull();
    expect(await attempt(LOCKED.email, "wrong")).toBeNull();
    let user = await prisma.user.findUniqueOrThrow({ where: { id: LOCKED.id } });
    expect(user.failedLoginCount).toBe(2);
    expect(user.lockedUntil).toBeNull();
    expect(await failuresFor(LOCKED.email)).toBe(2);

    // AppSetting.lockoutAttempts defaults to 5.
    for (let i = 0; i < 3; i++) expect(await attempt(LOCKED.email, "wrong")).toBeNull();
    user = await prisma.user.findUniqueOrThrow({ where: { id: LOCKED.id } });
    expect(user.failedLoginCount).toBe(5);
    expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

    // The fifth failure is what APPLIES the lock, and it records that on the
    // login_failed row (login_locked is written later - see below).
    const applying = await prisma.auditLog.findFirst({
      where: { action: "login_failed", accountId: LOCKED.id },
      orderBy: { createdAt: "desc" },
    });
    expect(applying?.after).toMatchObject({ failed: 5, locked: true });

    // A lockout must beat a CORRECT password - otherwise it is decoration.
    expect(await attempt(LOCKED.email, LOCKED.password)).toBeNull();
    const lockedAudit = await prisma.auditLog.findFirst({
      where: { action: "login_locked", accountId: LOCKED.id },
      orderBy: { createdAt: "desc" },
    });
    expect(lockedAudit).not.toBeNull();
  });
});

describe("rate limiting (per key, last minute)", () => {
  it("blocks after 10 failures for one key", async () => {
    // Seed the exact rows login_failed writes - cheaper than 10 attempts and
    // it proves the limiter counts what the failure path records.
    await prisma.auditLog.createMany({
      data: Array.from({ length: 10 }, () => ({
        action: "login_failed",
        entity: "auth",
        ip: `account:${RATE_ID}`,
        createdAt: new Date(),
      })),
    });

    expect(await attempt(RATE_ID, "anything")).toBeNull();
    expect(
      await prisma.auditLog.findFirst({
        where: { action: "login_rate_limited", ip: `account:${RATE_ID}` },
      }),
    ).not.toBeNull();
  });

  it("leaves other keys alone", async () => {
    const other = `other-${RUN}@test.local`;
    expect(await attempt(other, PASSWORD)).toBeNull(); // unknown user, but not limited
    expect(
      await prisma.auditLog.findFirst({
        where: { action: "login_rate_limited", ip: `account:${other}` },
      }),
    ).toBeNull();
  });
});

describe("successful sign-in", () => {
  it("returns the user, opens a registry row and resets the counters", async () => {
    await prisma.user.update({ where: { id: ACTIVE.id }, data: { failedLoginCount: 4 } });

    const result = await attempt(ACTIVE.email, PASSWORD, { "user-agent": "vitest/1.0" });

    expect(result).toMatchObject({ id: ACTIVE.id, locale: "bn", sessionVersion: 0 });
    const sessionId = (result as { sessionId: string }).sessionId;
    expect(sessionId).toBeTruthy();

    const user = await prisma.user.findUniqueOrThrow({ where: { id: ACTIVE.id } });
    expect(user.failedLoginCount).toBe(0); // reset on success
    expect(user.lockedUntil).toBeNull();
    expect(user.lastLoginAt).not.toBeNull();

    const session = await prisma.userSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(session.userId).toBe(ACTIVE.id);
    // Untrusted proxy: the recorded address is "direct", never a header the
    // client could have written itself.
    expect(session.ip).toBe("direct");
    expect(session.userAgent).toBe("vitest/1.0");
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + 11 * 3600_000);
    expect(session.revokedAt).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "login_success", accountId: ACTIVE.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ sessionId });
  });

  it("accepts the phone number as the identifier", async () => {
    expect(await attempt(ACTIVE.phone, PASSWORD)).toMatchObject({ id: ACTIVE.id });
    expect(await prisma.userSession.count({ where: { userId: ACTIVE.id } })).toBe(1);
  });

  it("rejects a wrong password for a phone login", async () => {
    expect(await attempt(ACTIVE.phone, "nope")).toBeNull();
    expect(await prisma.userSession.count({ where: { userId: ACTIVE.id } })).toBe(0);
  });

  it("trusts X-Forwarded-For only when TRUSTED_PROXY=1", async () => {
    const previous = process.env.TRUSTED_PROXY;
    try {
      delete process.env.TRUSTED_PROXY;
      await attempt(ACTIVE.email, PASSWORD, { "x-forwarded-for": "1.2.3.4" });
      const direct = await prisma.userSession.findFirstOrThrow({
        where: { userId: ACTIVE.id },
        orderBy: { createdAt: "desc" },
      });
      expect(direct.ip).toBe("direct"); // header ignored by default

      process.env.TRUSTED_PROXY = "1";
      await attempt(ACTIVE.email, PASSWORD, { "x-forwarded-for": "1.2.3.4, 10.0.0.1" });
      const proxied = await prisma.userSession.findFirstOrThrow({
        where: { userId: ACTIVE.id },
        orderBy: { createdAt: "desc" },
      });
      expect(proxied.ip).toBe("1.2.3.4"); // left-most hop is the client
      expect(proxied.id).not.toBe(direct.id);
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXY;
      else process.env.TRUSTED_PROXY = previous;
    }
  });
});
