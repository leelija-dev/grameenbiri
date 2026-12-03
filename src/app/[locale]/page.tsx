import { getTranslations, setRequestLocale } from "next-intl/server";

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("Auth");

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Grameen Biri</h1>
      <p className="text-muted-foreground">{t("heroTagline")}</p>
      <p className="text-sm text-muted-foreground">
        P0 scaffold — login and dashboards arrive with P1.
      </p>
    </div>
  );
}
