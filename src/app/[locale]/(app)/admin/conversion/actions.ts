"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { parseNum } from "@/lib/format";
import { localizeHref } from "@/i18n/routing";

/**
 * Packaging conversion config (rates + brand -> output item mapping, plus
 * the single packet item an entry posts its draw under until the brand split
 * exists).
 *
 * Lives apart from the general settings page on purpose: this is packaging
 * domain data that a packaging supervisor changes, and it is what every
 * packaging entry computes its stock draw from - so a bad value here is a
 * stock problem, not a preference.
 */

const BRANDS = ["bindu", "gram", "filter", "other"] as const;

export async function saveConversionAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "settings.manage");

  const locale = await getLocale();
  const back = localizeHref("/admin/conversion", locale);

  // Rates: biri per packet, never negative. `redirect` throws, so the loop
  // stops at the first bad value instead of writing a partial config.
  const rates: Record<(typeof BRANDS)[number], number> = {
    bindu: 0,
    gram: 0,
    filter: 0,
    other: 0,
  };
  for (const brand of BRANDS) {
    const value = parseNum(String(formData.get(`rate_${brand}`) ?? ""));
    if (!Number.isFinite(value) || value < 0) redirect(`${back}?err=rate`);
    rates[brand] = value;
  }

  // Output item per brand: empty means "this brand cannot be packaged yet".
  const items: Record<(typeof BRANDS)[number], string | null> = {
    bindu: null,
    gram: null,
    filter: null,
    other: null,
  };
  for (const brand of BRANDS) {
    const raw = String(formData.get(`item_${brand}`) ?? "").trim();
    items[brand] = raw === "" ? null : raw;
  }

  // The single item an entry posts its whole draw under while no brand split
  // is recorded. Empty means "entries cannot post their output yet".
  const outputRaw = String(formData.get("outputItemId") ?? "").trim();
  const outputItemId = outputRaw === "" ? null : outputRaw;

  // A stale dropdown must not write a dangling FK: every id has to exist and
  // still be an active item.
  const ids = [
    ...new Set(
      [...Object.values(items), outputItemId].filter((v): v is string => v !== null),
    ),
  ];
  if (ids.length > 0) {
    const existing = await prisma.stockItem.count({
      where: { id: { in: ids }, deletedAt: null },
    });
    if (existing !== ids.length) redirect(`${back}?err=item`);
  }

  const before = await prisma.appSetting.findUnique({ where: { id: "singleton" } });

  await prisma.appSetting.update({
    where: { id: "singleton" },
    data: {
      binduBiriPerPacket: rates.bindu,
      gramBiriPerPacket: rates.gram,
      filterBiriPerPacket: rates.filter,
      otherBiriPerPacket: rates.other,
      binduItemId: items.bindu,
      gramItemId: items.gram,
      filterItemId: items.filter,
      otherItemId: items.other,
      packagingOutputItemId: outputItemId,
    },
  });

  const after = await prisma.appSetting.findUnique({ where: { id: "singleton" } });
  await recordAudit({
    accountId: session.user.id,
    action: "conversion_updated",
    entity: "app_settings",
    entityId: "singleton",
    before,
    after,
  });

  redirect(`${back}?msg=1`);
}
