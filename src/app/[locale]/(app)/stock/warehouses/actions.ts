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
  if (!code || !nameBn || !nameEn) redirect(back(locale, { err: "code" }));

  const existing = await prisma.warehouse.findUnique({ where: { code } });
  if (existing) redirect(back(locale, { err: "dup" }));

  const wh = await prisma.warehouse.create({ data: { code, nameBn, nameEn } });
  await recordAudit({
    accountId: session.user.id,
    action: "warehouse_created",
    entity: "warehouse",
    entityId: wh.id,
    after: { code, nameBn, nameEn },
  });
  redirect(back(locale, { msg: "created" }));
}
