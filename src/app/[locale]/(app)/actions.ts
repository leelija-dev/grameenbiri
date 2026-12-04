"use server";

import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth, signOut } from "@/lib/auth";
import { localizeHref } from "@/i18n/routing";

/**
 * AppShell-compatible sign-out action (FormAction signature).
 *
 * JWT strategy means Auth.js's signOut only clears the cookie - the
 * UserSession registry row must be revoked HERE, otherwise a copied cookie
 * stays valid until expiry (the exact hole the registry exists to close).
 */
export async function signOutAction(): Promise<void> {
  const session = await auth();
  const sessionId = session?.user?.sessionId;

  if (sessionId) {
    await prisma.userSession
      .updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date(), revokedBy: "user-signout" },
      })
      .catch(() => undefined); // never block sign-out on a DB hiccup
  }

  const locale = await getLocale();
  await signOut({ redirect: false });
  redirect(localizeHref("/login", locale));
}
