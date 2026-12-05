"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { parseNum } from "@/lib/format";
import { localizeHref } from "@/i18n/routing";

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  await requirePermission(session.user.id, "settings.manage");

  const weekStartDay = parseNum(String(formData.get("weekStartDay")));
  const defaultLocale = String(formData.get("defaultLocale"));
  const passwordMinLength = parseNum(String(formData.get("passwordMinLength")));
  const sessionLifetimeHours = parseNum(String(formData.get("sessionLifetimeHours")));
  const sessionIdleTimeoutMinutes = parseNum(String(formData.get("sessionIdleTimeoutMinutes")));
  const lockoutAttempts = parseNum(String(formData.get("lockoutAttempts")));

  const before = await prisma.appSetting.findUnique({ where: { id: "singleton" } });

  await prisma.appSetting.update({
    where: { id: "singleton" },
    data: {
      ...(Number.isInteger(weekStartDay) && weekStartDay >= 0 && weekStartDay <= 6
        ? { weekStartDay }
        : {}),
      ...(defaultLocale === "bn" || defaultLocale === "en" ? { defaultLocale } : {}),
      ...(Number.isInteger(passwordMinLength) && passwordMinLength >= 8 && passwordMinLength <= 128
        ? { passwordMinLength }
        : {}),
      ...(Number.isInteger(sessionLifetimeHours) && sessionLifetimeHours >= 1 && sessionLifetimeHours <= 720
        ? { sessionLifetimeHours }
        : {}),
      ...(Number.isInteger(sessionIdleTimeoutMinutes) &&
      sessionIdleTimeoutMinutes >= 5 &&
      sessionIdleTimeoutMinutes <= 10080
        ? { sessionIdleTimeoutMinutes }
        : {}),
      ...(Number.isInteger(lockoutAttempts) && lockoutAttempts >= 3 && lockoutAttempts <= 50
        ? { lockoutAttempts }
        : {}),
    },
  });

  const after = await prisma.appSetting.findUnique({ where: { id: "singleton" } });
  await recordAudit({
    accountId: session.user.id,
    action: "settings_updated",
    entity: "app_settings",
    entityId: "singleton",
    before,
    after,
  });

  const locale = await getLocale();
  redirect(`${localizeHref("/admin/settings", locale)}?msg=1`);
}
