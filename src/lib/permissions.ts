import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";

/**
 * Effective permissions for a user (PLAN §6): role-union, then per-user
 * UserPermission overrides applied (granted=true adds, granted=false
 * revokes). Cached per request via React cache().
 *
 * This is the SINGLE source of truth consumed by server layouts, server
 * actions and API guards - the UI hides what you can't do, but every
 * mutation re-asserts here.
 */
export const getEffectivePermissions = cache(async (userId: string): Promise<Set<string>> => {
  const [rolePerms, overrides] = await Promise.all([
    prisma.permission.findMany({
      where: { roles: { some: { role: { users: { some: { userId } } } } } },
      select: { code: true },
    }),
    prisma.userPermission.findMany({
      where: { userId },
      select: { granted: true, permission: { select: { code: true } } },
    }),
  ]);

  const effective = new Set(rolePerms.map((p) => p.code));
  for (const o of overrides) {
    if (o.granted) effective.add(o.permission.code);
    else effective.delete(o.permission.code);
  }
  return effective;
});

/** Throwing guard for server actions / route handlers. */
export async function requirePermission(userId: string, code: string): Promise<void> {
  const perms = await getEffectivePermissions(userId);
  if (!perms.has(code)) {
    const err = new Error(`Missing permission: ${code}`);
    err.name = "PermissionDenied";
    throw err;
  }
}

/**
 * Page-level READ gate: resolves the session itself, redirects when the code
 * is missing, and hands back the userId for the page's other checks.
 *
 * `requirePermission` THROWS, which is right inside a server action (the
 * error boundary shows a generic failure) but would surface as a 500 during a
 * page render. Reads redirect instead - the same bounce the admin layout uses.
 *
 * This is layer 3 for reads. Without it, hiding a nav item (layer 1) was the
 * only thing stopping a direct URL hit: revoking `agent.read` hid the link
 * but `/agents` still rendered the full list.
 */
export async function requirePagePermission(code: string): Promise<string> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/login");
  const perms = await getEffectivePermissions(userId);
  if (!perms.has(code)) redirect("/dashboard");
  return userId;
}

/** Non-throwing check for conditional UI. */
export async function hasPermission(userId: string, code: string): Promise<boolean> {
  const perms = await getEffectivePermissions(userId);
  return perms.has(code);
}
