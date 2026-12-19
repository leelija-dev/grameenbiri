import { Badge, Button, Input, Label, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import {
  PAYMENT_CATEGORIES,
  PAYMENT_TYPES,
  listPaymentHistory,
  paymentHistoryTotals,
  type PaymentCategory,
  type PaymentType,
} from "@/server/payment-history";

import { MiscPaymentDialog } from "./payment-dialog";

export const metadata = { robots: { index: false, follow: false } };

const CATEGORY_LABEL: Record<PaymentCategory, string> = {
  raw_purchase: "catRawPurchase",
  return: "catReturn",
  biri_agent: "catBiriAgent",
  packaging_agent: "catPackaging",
  miscellaneous: "catMisc",
};
const TYPE_LABEL: Record<PaymentType, string> = {
  agent: "partyAgent",
  staff: "partyStaff",
  supplier: "typeSupplier",
  packaging: "typePackaging",
  payee: "typePayee",
};
const KIND_LABEL: Record<string, string> = {
  advance: "kindAdvance",
  payment: "kindPaymentP",
  due: "kindDue",
  a_c_pay: "kindAcPay",
  pre_adv: "kindPreAdv",
  misc: "kindMisc",
};
const METHOD_LABEL: Record<string, string> = {
  cash: "methodCash",
  bank: "methodBank",
  bKash: "methodBkash",
  nagad: "methodNagad",
  other: "methodOther",
};

function asEnum<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** "YYYY-MM-DD" -> Date, or undefined when absent/garbage. */
function day(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    cat?: string;
    type?: string;
    q?: string;
    from?: string;
    to?: string;
    msg?: string;
    err?: string;
    page?: string;
  }>;
}) {
  await requirePagePermission("payment.read");

  const t = await getTranslations("Payments");
  const sp = await searchParams;
  const category = asEnum(sp.cat, PAYMENT_CATEGORIES);
  const type = asEnum(sp.type, PAYMENT_TYPES);
  const q = sp.q?.trim() || undefined;
  const fromIso = sp.from;
  const toIso = sp.to;
  const from = day(fromIso);
  const to = day(toIso);
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canWrite = await hasPermission(userId, "payment.write");

  const filters = { type, q, from, to };
  const [{ rows, total }, totals] = await Promise.all([
    listPaymentHistory({ ...filters, category, take: PAGE_SIZE, skip: skipFor(page) }),
    paymentHistoryTotals(filters),
  ]);

  // Params every chip / card / form field carries along (page resets itself).
  const keep = new URLSearchParams();
  if (type) keep.set("type", type);
  if (q) keep.set("q", q);
  if (fromIso) keep.set("from", fromIso);
  if (toIso) keep.set("to", toIso);
  const hrefFor = (cat?: PaymentCategory) => {
    const params = new URLSearchParams(keep);
    if (cat) params.set("cat", cat);
    const qs = params.toString();
    return qs ? `/payments?${qs}` : "/payments";
  };

  const msgText = sp.msg === "created" ? t("paymentRecorded") : null;
  const errText =
    sp.err === "amount"
      ? t("errAmount")
      : sp.err === "payee"
        ? t("errPayee")
        : sp.err === "party"
          ? t("errParty")
          : null;

  const selectCls = "h-10 min-w-0 rounded-md border border-input bg-background px-2 text-sm";

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("paymentsTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("paymentsSubtitle")}</p>
        </div>
        {canWrite ? <MiscPaymentDialog /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* Category chips */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={hrefFor()}
          className={`rounded-lg border px-3 py-1.5 text-sm ${!category ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}
        >
          {t("filterAll")}
        </Link>
        {PAYMENT_CATEGORIES.map((cat) => (
          <Link
            key={cat}
            href={hrefFor(cat)}
            className={`rounded-lg border px-3 py-1.5 text-sm ${category === cat ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}
          >
            {t(CATEGORY_LABEL[cat] as "catRawPurchase")}
          </Link>
        ))}
      </div>

      {/* Search + type + date filters (URL-synced; submit resets paging) */}
      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-4"
      >
        <input type="hidden" name="cat" value={category ?? ""} />

        <div className="flex min-w-52 flex-col gap-1.5">
          <Label htmlFor="pf-q">{t("filterSearch")}</Label>
          <Input
            id="pf-q"
            name="q"
            defaultValue={q ?? ""}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pf-type">{t("filterType")}</Label>
          <select id="pf-type" name="type" defaultValue={type ?? ""} className={selectCls}>
            <option value="">{t("filterAll")}</option>
            {PAYMENT_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {t(TYPE_LABEL[pt] as "partyAgent")}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pf-from">{t("filterFrom")}</Label>
          <Input id="pf-from" name="from" type="date" defaultValue={fromIso ?? ""} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pf-to">{t("filterTo")}</Label>
          <Input id="pf-to" name="to" type="date" defaultValue={toIso ?? ""} />
        </div>

        <div className="flex items-center gap-2">
          <Button type="submit">{t("filterApply")}</Button>
          <Link
            href="/payments"
            className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:border-primary/50"
          >
            {t("filterClear")}
          </Link>
        </div>
      </form>

      {/* Per-category totals (respect every filter but the category itself) */}
      <div className="flex flex-wrap gap-3">
        {totals.map((row) => (
          <Link
            key={row.category}
            href={hrefFor(row.category)}
            className={`rounded-xl border px-4 py-3 ${category === row.category ? "border-primary bg-primary/5" : "border-border bg-card"}`}
          >
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              {t(CATEGORY_LABEL[row.category] as "catRawPurchase")}
            </div>
            <div className="mt-1 font-mono text-lg font-semibold">
              ₹<Num value={row.total} />
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {row.count} {t("colCount")}
              </span>
            </div>
          </Link>
        ))}
      </div>

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{t("colEntryDate")}</th>
              <th className="px-4 py-3">{t("colCategory")}</th>
              <th className="px-4 py-3">{t("colParty")}</th>
              <th className="px-4 py-3">{t("colKindP")}</th>
              <th className="px-4 py-3 text-right">{t("colAmountP")}</th>
              <th className="px-4 py-3">{t("colMethod")}</th>
              <th className="px-4 py-3">{t("colRemarks")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5">{r.date.toISOString().slice(0, 10)}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline">
                    {t(CATEGORY_LABEL[r.category] as "catRawPurchase")}
                  </Badge>
                </td>
                <td className="max-w-44 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {r.party ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  {r.kind ? (
                    <Badge variant="secondary">
                      {t((KIND_LABEL[r.kind] ?? "kindPaymentP") as "kindPaymentP")}
                    </Badge>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {r.amount == null ? "—" : <>₹<Num value={r.amount} /></>}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {r.method
                    ? t((METHOD_LABEL[r.method] ?? "methodOther") as "methodOther")
                    : "—"}
                </td>
                <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {r.note ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("noPayments2")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3 md:hidden">
          {rows.map((r) => (
            <MobileCard
              key={r.id}
              title={
                r.amount == null ? "—" : <>₹<Num value={r.amount} /></>
              }
              meta={r.date.toISOString().slice(0, 10)}
              badge={
                <>
                  <Badge variant="outline">
                    {t(CATEGORY_LABEL[r.category] as "catRawPurchase")}
                  </Badge>
                  {r.kind ? (
                    <Badge variant="secondary">
                      {t((KIND_LABEL[r.kind] ?? "kindPaymentP") as "kindPaymentP")}
                    </Badge>
                  ) : null}
                </>
              }
              fields={[
                { label: t("colParty"), value: r.party ?? "—" },
                ...(r.method
                  ? [
                      {
                        label: t("colMethod"),
                        value: t((METHOD_LABEL[r.method] ?? "methodOther") as "methodOther"),
                      },
                    ]
                  : []),
                { label: t("colRemarks"), value: r.note ?? "—", full: true },
              ]}
            />
          ))}
        </ul>
      )}

      <Pagination page={page} total={total} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
