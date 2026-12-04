"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import bcrypt from "bcryptjs";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";

/**
 * Admin user management actions (PLAN M10). Every action:
 *  1. authenticates, 2. requires its permission, 3. audits, 4. redirects
 *  with a message (PRG - no progressive-enhancement state needed).
 */

async function requireAdmin(action: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, action);
  return session;
}

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/admin/users", locale)}${qs ? `?${qs}` : ""}`;
}

export async function createUserAction(formData: FormData): Promise<void> {
  const session = await requireAdmin("user.manage");
  const locale = await getLocale();

  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim() || null;
  const phone = String(formData.get("phone") ?? "").trim() || null;
  const password = String(formData.get("password") ?? "");
  const roleIds = formData.getAll("roles").map(String);

  if (!name) redirect(back(locale, { err: "name" }));
  if (!email && !phone) redirect(back(locale, { err: "contact" }));
  if (password.length < 8) redirect(back(locale, { err: "password" }));
  if (roleIds.length === 0) redirect(back(locale, { err: "roles" }));

  const existing = await prisma.user.findFirst({
    where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
    select: { id: true },
  });
  if (existing) redirect(back(locale, { err: "duplicate" }));

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      name,
      email,
      phone,
      passwordHash,
      locale,
      roles: { create: roleIds.map((roleId) => ({ roleId })) },
    },
    select: { id: true },
  });

  await recordAudit({
    accountId: session.user.id,
    action: "user_created",
    entity: "user",
    entityId: user.id,
    after: { name, email, phone, roleIds },
  });
  redirect(back(locale, { msg: "created" }));
}

export async function updateUserRolesAction(formData: FormData): Promise<void> {
  const session = await requireAdmin("user.manage");
  const locale = await getLocale();

  const userId = String(formData.get("userId") ?? "");
  const roleIds = formData.getAll("roles").map(String);
  const registerRead = formData.get("toggle_register_read") === "on";
  const registerReadOn = formData.get("has_register_read") === "1";
  const exportPerm = formData.get("toggle_report_export") === "on";
  const exportPermOn = formData.get("has_report_export") === "1";

  if (!userId) redirect(back(locale, { err: "name" }));
  if (roleIds.length === 0) redirect(back(locale, { err: "roles" }));

  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!target) redirect(back(locale, { err: "missing" }));

  // Roles: replace the set atomically.
  await prisma.$transaction([
    prisma.userRole.deleteMany({ where: { userId } }),
    prisma.userRole.createMany({ data: roleIds.map((roleId) => ({ userId, roleId })) }),
  ]);

  // Per-user permission overrides (PLAN §6): granted=true adds, granted=false
  // revokes from the role union. Only write rows that CHANGED from the form's
  // hidden "current" flags to keep the table minimal.
  const overrides: { permissionCode: string; granted: boolean; current: boolean }[] = [
    { permissionCode: "register.read", granted: registerRead, current: registerReadOn },
    { permissionCode: "report.export", granted: exportPerm, current: exportPermOn },
  ];
  for (const o of overrides) {
    if (o.granted === o.current) continue;
    if (o.granted) {
      const perm = await prisma.permission.findUnique({ where: { code: o.permissionCode } });
      if (!perm) continue;
      await prisma.userPermission.upsert({
        where: { userId_permissionId: { userId, permissionId: perm.id } },
        update: { granted: true },
        create: { userId, permissionId: perm.id, granted: true },
      });
    } else {
      const perm = await prisma.permission.findUnique({ where: { code: o.permissionCode } });
      if (!perm) continue;
      await prisma.userPermission.deleteMany({ where: { userId, permissionId: perm.id } });
    }
  }

  await recordAudit({
    accountId: session.user.id,
    action: "user_roles_updated",
    entity: "user",
    entityId: userId,
    after: { roleIds, registerRead, reportExport: exportPerm },
  });
  redirect(back(locale, { msg: "updated" }));
}

export async function setUserActiveAction(formData: FormData): Promise<void> {
  const session = await requireAdmin("user.manage");
  const locale = await getLocale();

  const userId = String(formData.get("userId") ?? "");
  const active = formData.get("active") === "1";
  if (!userId) redirect(back(locale, { err: "missing" }));
  if (userId === session.user.id) redirect(back(locale, { err: "self" }));

  await prisma.user.update({ where: { id: userId }, data: { isActive: active } });
  if (!active) {
    // Deactivation must kill live sessions immediately (registry revocation).
    await prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedBy: "deactivated" },
    });
  }
  await recordAudit({
    accountId: session.user.id,
    action: active ? "user_activated" : "user_deactivated",
    entity: "user",
    entityId: userId,
    after: { isActive: active },
  });
  redirect(back(locale, { msg: "updated" }));
}

export async function resetPasswordAction(formData: FormData): Promise<void> {
  const session = await requireAdmin("user.manage");
  const locale = await getLocale();

  const userId = String(formData.get("userId") ?? "");
  const password = String(formData.get("password") ?? "");
  if (!userId || password.length < 8) redirect(back(locale, { err: "password" }));

  const passwordHash = await bcrypt.hash(password, 12);
  await prisma.user.update({ where: { id: userId }, data: { passwordHash } });
  // A password reset invalidates all outstanding sessions (stolen-cookie
  // mitigation) but does NOT bump sessionVersion (that would log the user
  // out of their own UI mid-reset flow) - revoke instead.
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedBy: "password-reset" },
  });
  await recordAudit({
    accountId: session.user.id,
    action: "user_password_reset",
    entity: "user",
    entityId: userId,
  });
  redirect(back(locale, { msg: "password" }));
}
