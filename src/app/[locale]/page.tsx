import { redirect } from "@/i18n/navigation";

/**
 * Root path = the PWA start URL, and what a bookmarked `/` resolves to.
 *
 * The proxy has already bounced signed-out visitors to /login, so anyone who
 * reaches this component is authenticated: send them into the app instead of
 * the old P0 scaffold placeholder (which was hardcoded English on a
 * bilingual product).
 */
export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return redirect({ href: "/dashboard", locale });
}
