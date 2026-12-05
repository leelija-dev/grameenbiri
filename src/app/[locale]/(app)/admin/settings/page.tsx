import { getTranslations } from "next-intl/server";
import { requirePagePermission } from "@/lib/permissions";

import { prisma } from "@/lib/db";

import { saveSettingsAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string }>;
}) {
  await requirePagePermission("settings.manage");

  const t = await getTranslations("Admin");
  const { msg } = await searchParams;
  const settings = await prisma.appSetting.findUnique({ where: { id: "singleton" } });

  const days = [
    { value: 1, key: "dayMon" },
    { value: 6, key: "daySat" },
    { value: 0, key: "daySun" },
  ];

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("settingsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("settingsSubtitle")}</p>
      </div>

      {msg ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          {t("settingsSaved")}
        </div>
      ) : null}

      <form action={saveSettingsAction} className="max-w-xl rounded-2xl border border-border bg-card p-6">
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="weekStartDay" className="text-sm font-medium">
              {t("settingWeekStart")}
            </label>
            <select
              id="weekStartDay"
              name="weekStartDay"
              defaultValue={settings?.weekStartDay ?? 1}
              className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              {days.map((d) => (
                <option key={d.value} value={d.value}>
                  {t(d.key as "dayMon")}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="defaultLocale" className="text-sm font-medium">
              {t("settingLocale")}
            </label>
            <select
              id="defaultLocale"
              name="defaultLocale"
              defaultValue={settings?.defaultLocale ?? "bn"}
              className="h-10 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="bn">বাংলা</option>
              <option value="en">English</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="passwordMinLength" className="text-sm font-medium">
              {t("settingPasswordMin")}
            </label>
            <input
              id="passwordMinLength"
              name="passwordMinLength"
              type="number"
              min={8}
              max={128}
              defaultValue={settings?.passwordMinLength ?? 8}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="lockoutAttempts" className="text-sm font-medium">
              {t("settingLockout")}
            </label>
            <input
              id="lockoutAttempts"
              name="lockoutAttempts"
              type="number"
              min={3}
              max={50}
              defaultValue={settings?.lockoutAttempts ?? 5}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sessionLifetimeHours" className="text-sm font-medium">
              {t("settingSessionHours")}
            </label>
            <input
              id="sessionLifetimeHours"
              name="sessionLifetimeHours"
              type="number"
              min={1}
              max={720}
              defaultValue={settings?.sessionLifetimeHours ?? 12}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="sessionIdleTimeoutMinutes" className="text-sm font-medium">
              {t("settingIdleMin")}
            </label>
            <input
              id="sessionIdleTimeoutMinutes"
              name="sessionIdleTimeoutMinutes"
              type="number"
              min={5}
              max={10080}
              defaultValue={settings?.sessionIdleTimeoutMinutes ?? 480}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            />
          </div>
        </div>

        <button
          type="submit"
          className="mt-6 h-10 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t("saveSettings")}
        </button>
      </form>
    </div>
  );
}
