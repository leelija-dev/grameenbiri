import { AppShell } from "@/components";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { AppLanguageSwitcher } from "@/components/language-switcher";
import { auth } from "@/lib/auth";
import { getEffectivePermissions } from "@/lib/permissions";

import { signOutAction } from "./actions";
import { buildNav } from "./nav";

/**
 * Authenticated app shell (PLAN M1/§6.2 layer 2): the session check lives
 * here so every page under (app) inherits it; per-page permission checks
 * layer on top via requirePermission() in actions / hasPermission() in UI.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  const [t, authT, perms] = await Promise.all([
    getTranslations("Chrome"),
    getTranslations("Auth"),
    getEffectivePermissions(session.user.id),
  ]);

  const can = (code: string) => perms.has(code);
  // Role label: first role code, humanized. (Full RBAC UI arrives in P1.)
  const roleLabel = perms.has("user.manage") ? t("roleAdmin") : t("roleStaff");

  return (
    <AppShell
      nav={buildNav((key) => t(key as never), can)}
      user={{ name: session.user.name ?? session.user.email ?? "", roleLabel }}
      signOut={signOutAction}
      brandHref="/dashboard"
      language={<AppLanguageSwitcher />}
      footerNote={
        <a
          href="https://leelija.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          {authT("poweredBy")}
        </a>
      }
    >
      {children}
    </AppShell>
  );
}
