import {
  AuthError,
  AuthPasswordField,
  AuthShell,
  AuthTextField,
  Button,
} from "@/components";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AppLanguageSwitcher } from "@/components/language-switcher";
import { auth } from "@/lib/auth";
import { redirect } from "@/i18n/navigation";

import { signInAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth");
  return {
    title: t("signInTitle"),
    description: t("signInSubtitle"),
    robots: { index: false, follow: false },
  };
}

const ERROR_KEYS = {
  invalid: "errorInvalid",
  missing: "errorMissing",
  session: "errorSession",
} as const;

/**
 * Sign in with email OR phone + password (PLAN M1).
 *
 * There is no self-service registration: accounts are provisioned by an
 * administrator.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}) {
  const t = await getTranslations("Auth");
  const { error, callbackUrl } = await searchParams;
  const errorKey = error ? ERROR_KEYS[error as keyof typeof ERROR_KEYS] : undefined;

  // Already signed in? Skip the form.
  const session = await auth();
  if (session?.user?.id) {
    redirect({ href: "/dashboard", locale: await getLocale() });
  }

  return (
    <AuthShell
      title={t("signInTitle")}
      subtitle={t("signInSubtitle")}
      language={<AppLanguageSwitcher />}
    >
      <form action={signInAction} className="flex flex-col gap-3.5">
        <input type="hidden" name="callbackUrl" value={callbackUrl ?? "/dashboard"} />

        <AuthTextField
          name="identifier"
          label={t("identifierLabel")}
          placeholder={t("identifierPlaceholder")}
          autoComplete="username"
        />
        <AuthPasswordField />

        {errorKey ? <AuthError>{t(errorKey)}</AuthError> : null}

        <Button type="submit" className="mt-3 h-14 w-full text-base font-semibold">
          {t("signInButton")}
        </Button>
      </form>

      <p className="mt-16 text-center text-sm text-muted-foreground">{t("contactAdminNote")}</p>
    </AuthShell>
  );
}
