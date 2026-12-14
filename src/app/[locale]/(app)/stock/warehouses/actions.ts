"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { localizeHref } from "@/i18n/routing";

function back(locale: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params).toString();
  return `${localizeHref("/stock/warehouses", locale)}${qs ? `?${qs}` : ""}`;
}

export async function createWarehouseAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "warehouse.manage");

  const locale = await getLocale();
  const code = String(formData.get("code") ?? "").trim();
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  if (!code || !nameBn || !nameEn) redirect(back(locale, { err: "code" }));

  const existing = await prisma.warehouse.findUnique({ where: { code } });
  if (existing) redirect(back(locale, { err: "dup" }));

  const wh = await prisma.warehouse.create({
    data: { code, nameBn, nameEn, address: address || null },
  });
  await recordAudit({
    accountId: session.user.id,
    action: "warehouse_created",
    entity: "warehouse",
    entityId: wh.id,
    after: { code, nameBn, nameEn, address: address || null },
  });
  redirect(back(locale, { msg: "created" }));
}

export async function updateWarehouseAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "warehouse.manage");

  const locale = await getLocale();
  const id = String(formData.get("id") ?? "");
  const nameBn = String(formData.get("nameBn") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  if (!id || !nameBn || !nameEn) redirect(back(locale, { err: "code" }));

  const existing = await prisma.warehouse.findUnique({ where: { id } });
  if (!existing) redirect(back(locale, { err: "code" }));

  // `code` is deliberately NOT read from the form: it is the warehouse's
  // natural key (unique, quoted in register footers and report labels), so
  // only the names and the address are mutable.
  const after = { nameBn, nameEn, address: address || null };
  await prisma.warehouse.update({ where: { id }, data: after });
  await recordAudit({
    accountId: session.user.id,
    action: "warehouse_updated",
    entity: "warehouse",
    entityId: id,
    before: {
      nameBn: existing.nameBn,
      nameEn: existing.nameEn,
      address: existing.address,
    },
    after,
  });
  redirect(back(locale, { msg: "updated" }));
}
