"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/permissions";
import { parseNum } from "@/lib/format";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";
import { resetPlatformLocaleCache } from "@/i18n/platform-locale";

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

  // The proxy reads AppSetting.defaultLocale from its OWN bundle, so an
  // in-module cache would keep serving the old value until its TTL expired.
  // The cache lives on globalThis (i18n/platform-locale.ts) - drop it here and
  // the very next request sees the new default.
  resetPlatformLocaleCache();

  // Changing the default also drops THIS visitor's remembered language pick:
  // an admin who had chosen Bengali would otherwise keep rendering Bengali and
  // conclude the setting did not take. Everyone else's pick is untouched.
  if (before?.defaultLocale !== after?.defaultLocale) (await cookies()).delete(LOCALE_COOKIE);

  // Always return on the BARE url - it re-resolves the platform default, so
  // the page you land on is the language you just saved. A locale-prefixed
  // redirect would either pin the old prefix or be re-interpreted as a pick.
  redirect("/admin/settings?msg=1");
}
