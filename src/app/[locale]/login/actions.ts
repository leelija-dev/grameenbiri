"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { signIn } from "@/lib/auth";
import { localizeHref, unlocalizeHref } from "@/i18n/routing";

/**
 * Only same-site paths may be used as a post-login destination.
 *
 * `//host` is protocol-relative and `/\host` leaves the site too (browsers
 * normalize `\` to `/` in the authority), while embedded control characters
 * can be stripped away to re-form `//` — all three are rejected.
 */
function safeCallbackUrl(raw: string): string {
  if (!raw.startsWith("/") || raw.startsWith("//")) return "";
  if (raw.includes("\\")) return "";
  if ([...raw].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return "";
  return raw;
}

/** Deep links outside this set are honoured; anything generic lands on /dashboard. */
const GENERIC_DESTINATIONS = new Set(["", "/", "/dashboard", "/login"]);

export async function signInAction(formData: FormData): Promise<void> {
  const identifier = String(formData.get("identifier") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const callbackUrl = safeCallbackUrl(String(formData.get("callbackUrl") ?? ""));
  const locale = await getLocale();

  if (!identifier || !password) {
    redirect(`${localizeHref("/login", locale)}?error=missing`);
  }

  // next-auth (5.0.0-beta.32) returns the post-sign-in URL as a plain string,
  // never {ok}: success carries redirectTo, failure a URL with error=... in it.
  let signInUrl: unknown;
  try {
    signInUrl = await signIn("credentials", {
      identifier,
      password,
      redirect: false,
      redirectTo: callbackUrl || localizeHref("/dashboard", locale),
    });
  } catch {
    signInUrl = undefined;
  }

  if (typeof signInUrl !== "string" || /[?&]error=/.test(signInUrl)) {
    redirect(`${localizeHref("/login", locale)}?error=invalid`);
  }

  // Deep links may already carry a locale prefix; only the generic check needs
  // it stripped - redirect to the ORIGINAL path, or /en/stock/movements would
  // come back as bare /stock/movements (locale silently dropped).
  const target = callbackUrl;
  if (!GENERIC_DESTINATIONS.has(unlocalizeHref(callbackUrl))) {
    redirect(target);
  }

  redirect(localizeHref("/dashboard", locale));
}
