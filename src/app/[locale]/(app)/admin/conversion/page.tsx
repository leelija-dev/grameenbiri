import { getTranslations } from "next-intl/server";

import { requirePagePermission } from "@/lib/permissions";
import { Link } from "@/i18n/navigation";

import { prisma } from "@/lib/db";

import { saveConversionAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

const BRANDS = ["bindu", "gram", "filter", "other"] as const;
type Brand = (typeof BRANDS)[number];

const RATE_FIELD: Record<Brand, string> = {
  bindu: "binduBiriPerPacket",
  gram: "gramBiriPerPacket",
  filter: "filterBiriPerPacket",
  other: "otherBiriPerPacket",
};
const ITEM_FIELD: Record<Brand, string> = {
  bindu: "binduItemId",
  gram: "gramItemId",
  filter: "filterItemId",
  other: "otherItemId",
};
/** Brand column labels, shared with the packaging sheet itself. */
const BRAND_LABEL: Record<Brand, "colBindu" | "colGram" | "colFilter" | "colOther"> = {
  bindu: "colBindu",
  gram: "colGram",
  filter: "colFilter",
  other: "colOther",
};

const ERRORS: Record<string, "conversionErrRate" | "conversionErrItem"> = {
  rate: "conversionErrRate",
  item: "conversionErrItem",
};

/**
 * Packaging conversion (PLAN: packaging <-> warehouse stock): the four
 * "biri per packet" rates and the brand -> finished item mapping that every
 * packaging entry uses to work out its stock draw. Kept out of the general
 * settings page so it reads as packaging configuration, not preferences.
 */
export default async function ConversionPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string }>;
}) {
  await requirePagePermission("settings.manage");

  const t = await getTranslations("Admin");
  const tp = await getTranslations("Packaging");
  const { msg, err } = await searchParams;

  const [settings, items] = await Promise.all([
    prisma.appSetting.findUnique({ where: { id: "singleton" } }),
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameEn: true, nameBn: true, kind: true },
    }),
  ]);

  // Finished items first: that is what a packaging entry should be adding.
  // A stable secondary sort keeps the dropdown from jumping between renders.
  const sorted = [...items].sort((a, b) => {
    if (a.kind === b.kind) return 0;
    return a.kind === "finished" ? -1 : b.kind === "finished" ? 1 : 0;
  });

  const errKey = err && err in ERRORS ? ERRORS[err] : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("conversionTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("conversionSubtitle")}</p>
      </div>

      {msg ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          {t("conversionSaved")}
        </div>
      ) : null}
      {errKey ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t(errKey)}
        </div>
      ) : null}

      <div className="max-w-3xl rounded-2xl border border-border bg-card p-5">
        <p className="text-sm text-muted-foreground">{t("conversionFormula")}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t("conversionFinishedHint")}</p>

        {sorted.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            {t("conversionNoItems")}{" "}
            <Link href="/stock/items" className="underline underline-offset-2">
              {t("conversionItemsLink")}
            </Link>
          </p>
        ) : null}

        <form action={saveConversionAction} className="mt-5 flex flex-col gap-4">
          {/* What an entry posts back while it records no brand split. */}
          <div className="rounded-xl border border-border bg-background p-4">
            <div className="font-medium">{t("conversionOutputItemLabel")}</div>
            <p className="mt-1 text-xs text-muted-foreground">{t("conversionOutputItemHint")}</p>
            <div className="mt-3">
              <select
                id="output-item"
                name="outputItemId"
                defaultValue={String(settings?.packagingOutputItemId ?? "")}
                disabled={sorted.length === 0}
                aria-label={t("conversionOutputItemLabel")}
                className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
              >
                <option value="">{t("conversionNoItem")}</option>
                {sorted.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} — {item.nameEn}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {BRANDS.map((brand) => {
            const rateValue = Number(settings?.[RATE_FIELD[brand] as "binduBiriPerPacket"] ?? 0);
            const itemId = String(settings?.[ITEM_FIELD[brand] as "binduItemId"] ?? "");
            return (
              <div
                key={brand}
                className="rounded-xl border border-border bg-background p-4"
              >
                <div className="font-medium">{tp(BRAND_LABEL[brand])}</div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`rate-${brand}`} className="text-sm font-medium">
                      {t("conversionRateLabel")}
                    </label>
                    <input
                      id={`rate-${brand}`}
                      name={`rate_${brand}`}
                      type="number"
                      min={0}
                      step="any"
                      defaultValue={rateValue}
                      className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`item-${brand}`} className="text-sm font-medium">
                      {t("conversionItemLabel")}
                    </label>
                    <select
                      id={`item-${brand}`}
                      name={`item_${brand}`}
                      defaultValue={itemId}
                      disabled={sorted.length === 0}
                      className="h-10 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
                    >
                      <option value="">{t("conversionNoItem")}</option>
                      {sorted.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.code} — {item.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })}

          <div>
            <button
              type="submit"
              disabled={sorted.length === 0}
              className="h-10 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
            >
              {t("conversionSave")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
