import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { prisma } from "@/lib/db";
import { listPayments, paymentTotals } from "@/server/payments";

import { PaymentDialog } from "./payment-dialog";

export const metadata = { robots: { index: false, follow: false } };

const KIND_LABEL: Record<string, string> = {
  advance: "kindAdvance",
  payment: "kindPaymentP",
  due: "kindDue",
  a_c_pay: "kindAcPay",
};
const TYPE_LABEL: Record<string, string> = {
  agent: "partyAgent",
  weekly_record: "partyWeekly",
  staff: "partyStaff",
};
const METHOD_LABEL: Record<string, string> = {
  cash: "methodCash",
  bank: "methodBank",
  bKash: "methodBkash",
  nagad: "methodNagad",
  other: "methodOther",
};

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ partyType?: string; kind?: string; msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("payment.read");

  const t = await getTranslations("Payments");
  const sp = await searchParams;
  const { partyType, kind, msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canWrite = await hasPermission(userId, "payment.write");

  const [payments, totals, agents, records, staff, paymentCount] = await Promise.all([
    listPayments({
      partyType: (partyType as never) || undefined,
      kind: (kind as never) || undefined,
      take: PAGE_SIZE,
      skip: skipFor(page),
    }),
    paymentTotals((partyType as never) || undefined),
    prisma.agent.findMany({
      where: { deletedAt: null },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.weeklyRecord.findMany({
      orderBy: { weekStart: "desc" },
      take: 100,
      include: { agent: { select: { name: true } }, registerBook: { select: { code: true } } },
    }),
    prisma.user.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.paymentRecord.count({
      where: {
        ...(partyType ? { partyType: partyType as never } : {}),
        ...(kind ? { kind: kind as never } : {}),
      },
    }),
  ]);

  const partyOpts = (list: { id: string; code?: string; name: string; registerBook?: { code: string }; agent?: { name: string } }[]) =>
    list.map((p) => ({
      id: p.id,
      label: "code" in p && p.code ? `${p.code} — ${p.name}` : p.name,
    }));

  const msgText = msg === "created" ? t("paymentRecorded") : null;
  const errText = err === "amount" ? t("errAmount") : err === "party" ? t("errParty") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("paymentsTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("paymentsSubtitle")}</p>
        </div>
        {canWrite ? (
          <PaymentDialog
            agents={partyOpts(agents)}
            records={records.map((r) => ({
              id: r.id,
              label: `${r.registerBook ? `${r.registerBook.code} ` : ""}Sl.${r.recordCode} — ${r.agent.name} (${r.weekStart.toISOString().slice(0, 10)})`,
            }))}
            staff={partyOpts(staff)}
          />
        ) : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* Filter chips + totals */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/payments"
          className={`rounded-lg border px-3 py-1.5 text-sm ${!partyType && !kind ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}
        >
          {t("filterAll")}
        </Link>
        {Object.entries(TYPE_LABEL).map(([code, key]) => (
          <Link
            key={code}
            href={`/payments?partyType=${code}`}
            className={`rounded-lg border px-3 py-1.5 text-sm ${partyType === code ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card"}`}
          >
            {t(key as "partyAgent")}
          </Link>
        ))}
      </div>

      {totals.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          {totals.map((row) => (
            <div key={row.kind} className="rounded-xl border border-border bg-card px-4 py-3">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                {t((KIND_LABEL[row.kind] ?? "kindPaymentP") as "kindPaymentP")}
              </div>
              <div className="mt-1 font-mono text-lg font-semibold">
                ₹{<Num value={row.total} />}
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  {row.count} {t("colCount")}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[800px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{t("colEntryDate")}</th>
              <th className="px-4 py-3">{t("colPartyType")}</th>
              <th className="px-4 py-3">{t("colKindP")}</th>
              <th className="px-4 py-3 text-right">{t("colAmountP")}</th>
              <th className="px-4 py-3">{t("colMethod")}</th>
              <th className="px-4 py-3">{t("colParty")}</th>
              <th className="px-4 py-3">{t("colRemarks")}</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5">{p.paidOn.toISOString().slice(0, 10)}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline">{t((TYPE_LABEL[p.partyType] ?? "partyAgent") as "partyAgent")}</Badge>
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant="secondary">{t((KIND_LABEL[p.kind] ?? "kindPaymentP") as "kindPaymentP")}</Badge>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">₹{<Num value={Number(p.amount)} />}</td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {t((METHOD_LABEL[p.method] ?? "methodOther") as "methodOther")}
                </td>
                <td className="max-w-44 truncate px-4 py-2.5 text-xs text-muted-foreground">{p.partyId}</td>
                <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                  {p.note ?? p.recordedBy?.name ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {payments.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("noPayments2")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3 md:hidden">
          {payments.map((p) => (
            <MobileCard
              key={p.id}
              title={<>₹<Num value={Number(p.amount)} /></>}
              meta={p.paidOn.toISOString().slice(0, 10)}
              badge={
                <>
                  <Badge variant="outline">
                    {t((TYPE_LABEL[p.partyType] ?? "partyAgent") as "partyAgent")}
                  </Badge>
                  <Badge variant="secondary">
                    {t((KIND_LABEL[p.kind] ?? "kindPaymentP") as "kindPaymentP")}
                  </Badge>
                </>
              }
              fields={[
                {
                  label: t("colMethod"),
                  value: t((METHOD_LABEL[p.method] ?? "methodOther") as "methodOther"),
                },
                { label: t("colParty"), value: <span className="font-mono">{p.partyId}</span> },
                {
                  label: t("colRemarks"),
                  value: p.note ?? p.recordedBy?.name ?? "—",
                  full: true,
                },
              ]}
            />
          ))}
        </ul>
      )}

      <Pagination page={page} total={paymentCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
