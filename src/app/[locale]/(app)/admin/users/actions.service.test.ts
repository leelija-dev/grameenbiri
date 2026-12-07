import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import {
  createUserAction,
  resetPasswordAction,
  setUserActiveAction,
  updateUserRolesAction,
} from "./actions";

/**
 * Admin user-management actions (PLAN M10): create, roles + per-user
 * permission overrides, activate/deactivate, password reset.
 *
 * Users created here are never deleted: audit_log is append-only and its
 * account_id FK is ON DELETE SET NULL, so removing a user would try to UPDATE
 * a row the trigger rejects. Emails are therefore unique per run instead.
 */

/** Unique per run so a second run never trips the duplicate guard. */
const RUN = Date.now().toString(36);
const NEW_EMAIL = `svc-new-${RUN}@grameenbiri.local`;

/** A stable target for deactivate / password-reset (upserted, never deleted). */
const TARGET_ID = "svc-user-target";
const TARGET_EMAIL = "svc-target@grameenbiri.local";

beforeAll(async () => {
  await seedFixtures();
  await prisma.user.upsert({
    where: { id: TARGET_ID },
    update: { isActive: true, deletedAt: null },
    create: {
      id: TARGET_ID,
      email: TARGET_EMAIL,
      name: "Target User",
      passwordHash: "not-a-real-hash",
      locale: "bn",
    },
  });
});

beforeEach(async () => {
  resetActionContext();
  // Leave the target usable for the next test. Sessions are created fresh by
  // the tests that need them, so nothing has to be un-revoked here.
  await prisma.user.update({
    where: { id: TARGET_ID },
    data: { isActive: true, lockedUntil: null, failedLoginCount: 0 },
  });
});

async function roleId(code: string): Promise<string> {
  const role = await prisma.role.findUniqueOrThrow({ where: { code } });
  return role.id;
}

describe("createUserAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(createUserAction(form({ name: "X", email: "x@y.z", password: "12345678" }))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without user.manage", async () => {
    actAs("no-such-user");
    await expect(createUserAction(form({ name: "X", email: "x@y.z", password: "12345678" }))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
  });

  it("requires a name", async () => {
    await createUserAction(form({ name: "", email: "x@y.z", password: "12345678" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/admin/users?err=name");
  });

  it("requires an email or a phone", async () => {
    await createUserAction(form({ name: "No Contact", password: "12345678" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=contact");
  });

  it("requires a password of at least 8 characters", async () => {
    await createUserAction(
      form({ name: "Short", email: "x@y.z", password: "1234567" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=password");
  });

  it("requires at least one role", async () => {
    await createUserAction(
      form({ name: "Roleless", email: "x@y.z", password: "12345678" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=roles");
  });

  it("rejects a duplicate contact", async () => {
    // Roles are validated before the duplicate check, so supply one.
    const role = await roleId("viewer");
    await createUserAction(
      form({ name: "Dupe", email: FIX.userEmail, password: "12345678", roles: role }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=duplicate");
  });

  it("creates a user with a hashed password and the chosen role", async () => {
    const role = await roleId("register_entry");
    await createUserAction(
      form({
        name: "Act User",
        email: NEW_EMAIL,
        password: "secret123",
        roles: role,
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/users?msg=created");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: NEW_EMAIL } });
    expect(user.name).toBe("Act User");
    // Never stored in the clear.
    expect(user.passwordHash).not.toBe("secret123");
    expect(await bcrypt.compare("secret123", user.passwordHash)).toBe(true);
    expect(await bcrypt.compare("wrong-password", user.passwordHash)).toBe(false);

    const roles = await prisma.userRole.findMany({ where: { userId: user.id } });
    expect(roles.map((r) => r.roleId)).toEqual([role]);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "user_created", entityId: user.id },
    });
    expect(audit?.after).toMatchObject({ name: "Act User" });
    expect(audit?.accountId).toBe(FIX.userId);
  });
});

describe("updateUserRolesAction", () => {
  it("requires a target user", async () => {
    await updateUserRolesAction(form({ userId: "", roles: "x" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=name");
  });

  it("requires at least one role", async () => {
    await updateUserRolesAction(form({ userId: TARGET_ID })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=roles");
  });

  it("rejects an unknown target", async () => {
    await updateUserRolesAction(form({ userId: "ghost", roles: "x" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=missing");
  });

  it("replaces the role set atomically", async () => {
    const viewer = await roleId("viewer");
    const packaging = await roleId("packaging");

    await updateUserRolesAction(
      form({ userId: TARGET_ID, roles: viewer }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?msg=updated");
    expect(
      (await prisma.userRole.findMany({ where: { userId: TARGET_ID } })).map((r) => r.roleId),
    ).toEqual([viewer]);

    await updateUserRolesAction(
      form({ userId: TARGET_ID, roles: packaging }),
    ).catch(() => undefined);
    expect(
      (await prisma.userRole.findMany({ where: { userId: TARGET_ID } })).map((r) => r.roleId),
    ).toEqual([packaging]); // replaced, not appended
  });

  it("grants register.read as a per-user override when toggled on", async () => {
    const viewer = await roleId("viewer");
    await updateUserRolesAction(
      form({
        userId: TARGET_ID,
        roles: viewer,
        toggle_register_read: "on",
        has_register_read: "0",
      }),
    ).catch(() => undefined);

    const override = await prisma.userPermission.findFirst({
      where: { userId: TARGET_ID, permission: { code: "register.read" } },
      include: { permission: true },
    });
    expect(override?.granted).toBe(true);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "user_roles_updated", entityId: TARGET_ID },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ registerRead: true });
  });

  it("removes the override when toggled off", async () => {
    const viewer = await roleId("viewer");
    await updateUserRolesAction(
      form({ userId: TARGET_ID, roles: viewer, toggle_register_read: "on", has_register_read: "0" }),
    ).catch(() => undefined);
    expect(
      await prisma.userPermission.count({
        where: { userId: TARGET_ID, permission: { code: "register.read" } },
      }),
    ).toBe(1);

    await updateUserRolesAction(
      form({ userId: TARGET_ID, roles: viewer, has_register_read: "1" }),
    ).catch(() => undefined);
    expect(
      await prisma.userPermission.count({
        where: { userId: TARGET_ID, permission: { code: "register.read" } },
      }),
    ).toBe(0);
  });
});

describe("setUserActiveAction", () => {
  it("requires a target", async () => {
    await setUserActiveAction(form({ userId: "" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=missing");
  });

  it("refuses to deactivate yourself", async () => {
    await setUserActiveAction(form({ userId: FIX.userId, active: "0" })).catch(() => undefined);
    expect(lastRedirect()).toBe("/admin/users?err=self");
    const me = await prisma.user.findUniqueOrThrow({ where: { id: FIX.userId } });
    expect(me.isActive).toBe(true);
  });

  it("deactivates a user and kills their live sessions immediately", async () => {
    const session = await prisma.userSession.create({
      data: {
        userId: TARGET_ID,
        expiresAt: new Date(Date.now() + 3_600_000),
        ip: "127.0.0.1",
        lastSeenAt: new Date(),
      },
    });

    await setUserActiveAction(form({ userId: TARGET_ID, active: "0" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/users?msg=updated");
    const target = await prisma.user.findUniqueOrThrow({ where: { id: TARGET_ID } });
    expect(target.isActive).toBe(false);

    // Deactivation must not leave a usable cookie behind.
    const row = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(row.revokedAt).not.toBeNull();
  });

  it("reactivates a user", async () => {
    await setUserActiveAction(form({ userId: TARGET_ID, active: "0" })).catch(() => undefined);
    await setUserActiveAction(form({ userId: TARGET_ID, active: "1" })).catch(() => undefined);

    const target = await prisma.user.findUniqueOrThrow({ where: { id: TARGET_ID } });
    expect(target.isActive).toBe(true);
  });
});

describe("resetPasswordAction", () => {
  it("requires a password of at least 8 characters", async () => {
    await resetPasswordAction(form({ userId: TARGET_ID, password: "short" })).catch(
      () => undefined,
    );
    expect(lastRedirect()).toBe("/admin/users?err=password");
  });

  it("hashes the new password and revokes existing sessions", async () => {
    const session = await prisma.userSession.create({
      data: {
        userId: TARGET_ID,
        expiresAt: new Date(Date.now() + 3_600_000),
        ip: "127.0.0.1",
        lastSeenAt: new Date(),
      },
    });
    const before = await prisma.user.findUniqueOrThrow({ where: { id: TARGET_ID } });

    await resetPasswordAction(
      form({ userId: TARGET_ID, password: "brand-new-pass" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/users?msg=password");
    const after = await prisma.user.findUniqueOrThrow({ where: { id: TARGET_ID } });
    expect(after.passwordHash).not.toBe(before.passwordHash);
    expect(await bcrypt.compare("brand-new-pass", after.passwordHash)).toBe(true);

    // A reset invalidates outstanding cookies (stolen-cookie mitigation).
    const row = await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(row.revokedAt).not.toBeNull();
  });
});
