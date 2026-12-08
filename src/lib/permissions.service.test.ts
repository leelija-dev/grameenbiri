import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  getEffectivePermissions,
  hasPermission,
  requirePagePermission,
  requirePermission,
} from "@/lib/permissions";
import { ROLE_MATRIX } from "@/lib/rbac-catalog";
import { actAs, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

/**
 * Effective permissions (PLAN §6): role union, then per-user overrides
 * (granted=true adds, granted=false revokes). This is the single source of
 * truth every server guard consults, so the union/override algebra is what
 * gets pinned down here.
 *
 * Four probe users, one job each, with ALL database state written in
 * beforeAll: getEffectivePermissions is wrapped in React cache(), so a test
 * must never mutate a user's rows between two reads of that same user.
 * Probe users carry no audit rows (nothing here audits), so afterAll can
 * delete them outright.
 */

const UNION = "svc-perm-union"; // viewer role, no overrides -> the 7 viewer codes
const REVOKE = "svc-perm-revoke"; // viewer role, agent.read revoked -> 6 codes
const GRANT = "svc-perm-grant"; // no role, report.export granted -> exactly 1
const PLAIN = "svc-perm-plain"; // no role, no overrides -> empty

const VIEWER_CODES = ROLE_MATRIX.viewer;

async function upsertUser(id: string): Promise<void> {
  await prisma.user.upsert({
    where: { id },
    update: { isActive: true, deletedAt: null },
    create: {
      id,
      email: `${id}@grameenbiri.local`,
      name: `Probe ${id}`,
      passwordHash: "not-a-real-hash",
      locale: "bn",
    },
  });
}

async function setOverride(userId: string, code: string, granted: boolean): Promise<void> {
  const permission = await prisma.permission.findUniqueOrThrow({ where: { code } });
  await prisma.userPermission.deleteMany({ where: { userId, permissionId: permission.id } });
  await prisma.userPermission.create({ data: { userId, permissionId: permission.id, granted } });
}

beforeAll(async () => {
  await seedFixtures();

  for (const id of [UNION, REVOKE, GRANT, PLAIN]) await upsertUser(id);

  const viewer = await prisma.role.findUniqueOrThrow({ where: { code: "viewer" } });
  for (const id of [UNION, REVOKE]) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: id, roleId: viewer.id } },
      update: {},
      create: { userId: id, roleId: viewer.id },
    });
  }

  // Overrides written BEFORE any read of these users (see cache note above).
  await setOverride(REVOKE, "agent.read", false);
  await setOverride(GRANT, "report.export", true);
});

beforeEach(resetActionContext);

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [UNION, REVOKE, GRANT, PLAIN] } } });
});

describe("getEffectivePermissions", () => {
  it("returns exactly the role's matrix codes when there are no overrides", async () => {
    const perms = await getEffectivePermissions(UNION);
    expect([...perms].sort()).toEqual([...VIEWER_CODES].sort());
    // The documented absences of the read-only role:
    expect(perms.has("user.manage")).toBe(false);
    expect(perms.has("report.export")).toBe(false);
  });

  it("granted=false revokes a single code from the role union", async () => {
    const perms = await getEffectivePermissions(REVOKE);
    expect(perms.has("agent.read")).toBe(false); // revoked
    expect(perms.has("stock.read")).toBe(true); // unrelated code untouched
    expect(perms.size).toBe(VIEWER_CODES.length - 1);
    // Everything else survived the one revocation.
    for (const code of VIEWER_CODES) {
      if (code !== "agent.read") expect(perms.has(code)).toBe(true);
    }
  });

  it("granted=true adds a code the role never had", async () => {
    const perms = await getEffectivePermissions(GRANT);
    expect(perms.has("report.export")).toBe(true);
    expect(perms.size).toBe(1); // no role -> only the override
  });

  it("a user with no role and no overrides gets an empty set", async () => {
    const perms = await getEffectivePermissions(PLAIN);
    expect(perms.size).toBe(0);
  });
});

describe("requirePermission", () => {
  it("resolves when the code is held", async () => {
    await expect(requirePermission(UNION, "stock.read")).resolves.toBeUndefined();
  });

  it("throws PermissionDenied when the code is missing", async () => {
    await expect(requirePermission(UNION, "user.manage")).rejects.toMatchObject({
      name: "PermissionDenied",
    });
  });

  it("honours a revocation: the role has it, the user does not", async () => {
    await expect(requirePermission(REVOKE, "agent.read")).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    await expect(requirePermission(REVOKE, "stock.read")).resolves.toBeUndefined();
  });
});

describe("hasPermission", () => {
  it("answers true/false without throwing", async () => {
    expect(await hasPermission(UNION, "stock.read")).toBe(true);
    expect(await hasPermission(UNION, "role.manage")).toBe(false);
    expect(await hasPermission(GRANT, "report.export")).toBe(true);
    expect(await hasPermission(PLAIN, "report.read")).toBe(false);
  });
});

describe("requirePagePermission (layer-3 read gate)", () => {
  it("redirects a signed-out request to /login", async () => {
    actAs(null);
    await expect(requirePagePermission("stock.read")).rejects.toThrow("REDIRECT:/login");
    expect(lastRedirect()).toBe("/login");
  });

  it("redirects an under-privileged user to /dashboard", async () => {
    actAs(PLAIN);
    await expect(requirePagePermission("stock.read")).rejects.toThrow("REDIRECT:/dashboard");
    expect(lastRedirect()).toBe("/dashboard");
  });

  it("returns the userId when the permission is held", async () => {
    actAs(UNION);
    await expect(requirePagePermission("stock.read")).resolves.toBe(UNION);
  });

  it("lets the seeded admin through for an admin-only code", async () => {
    actAs(FIX.userId);
    await expect(requirePagePermission("user.manage")).resolves.toBe(FIX.userId);
  });
});
