import { getTranslations } from "next-intl/server";

import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";

/**
 * Dashboard (P1 landing): who am I, what can I do. KPI cards and the
 * weekly-records navigator grid arrive with P2/P4 (PLAN M2).
 */
export default async function DashboardPage() {
  const session = await auth();
  const [t, perms] = await Promise.all([
    getTranslations("Dashboard"),
    getEffectivePermissions(session?.user?.id ?? ""),
  ]);

  const permissionList = [...perms].sort();

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("welcome", { name: session?.user?.name ?? "" })}
        </h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("roleCard")}
          </p>
          <p className="mt-2 text-lg font-semibold">
            {perms.has("user.manage") ? t("roleAdmin") : t("roleStaff")}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("permissionsCard")}
          </p>
          <p className="mt-2 text-lg font-semibold">{t("permissionCount", { count: perms.size })}</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("accountCard")}
          </p>
          <p className="mt-2 truncate text-lg font-semibold">
            {session?.user?.email ?? session?.user?.name ?? ""}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("permissionsListTitle")}
        </p>
        <ul className="mt-3 flex flex-wrap gap-2">
          {permissionList.map((code) => (
            <li
              key={code}
              className="rounded-full border border-border bg-background px-2.5 py-1 font-mono text-xs text-muted-foreground"
            >
              {code}
            </li>
          ))}
        </ul>
      </div>

      <p className="text-sm text-muted-foreground">{t("comingSoon")}</p>
    </div>
  );
}
