import { Badge } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getRecordDetail } from "@/server/registers/records";

import { AddMovementForm } from "@/components/agent-week/add-movement-form";
import { AddPaymentForm } from "@/components/agent-week/add-payment-form";
import { DailyEntriesForm } from "@/components/agent-week/daily-entries-form";
import { RecordActions } from "@/components/agent-week/record-actions";

export const metadata = { robots: { index: false, follow: false } };

const MSG: Record<string, string> = {
  entries: "entriesSaved",
  movement: "movementAdded",
  payment: "paymentAdded",
  final: "recordFinalized",
  closed: "recordClosed",
  reopened: "recordReopened",
  record_created: "recordCreated",
};
const ERR: Record<string, string> = {
  final: "errNotFinal",
  closed: "errQty",
  not_final: "errNotFinal",
  no_entries: "errNoEntries",
  bad_date: "errDate",
  bad_qty: "errQty",
  forbidden: "errForbidden",
  not_found: "errNotFound",
  record_exists: "errRecordExists",
};

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  given: "kindGiven",
  received: "kindReceived",
  returned: "kindReturned",
};
const PAY_LABEL: Record<string, string> = {
  pre_adv: "kindPreAdv",
  advance: "kindAdvance",
  payment: "kindPayment",
  a_c_pay: "kindAcPay",
};

function dayRows(start: Date, end: Date): Date[] {
  const days: Date[] = [];
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + 86_400_000)) {
    days.push(new Date(d));
  }
  return days;
}

export default async function RecordSheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookId: string; recordId: string }>;
  searchParams: Promise<{ msg?: string; err?: string }>;
}) {
  await requirePagePermission("register.read");

  const t = await getTranslations("Registers");
  const { bookId, recordId } = await params;
  const { msg, err } = await searchParams;
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canEntry, canClose, canAssign] = await Promise.all([
    hasPermission(userId, "register.entry"),
    hasPermission(userId, "register.close"),
    hasPermission(userId, "register.assign_books"),
  ]);

  const detail = await getRecordDetail(recordId, { userId, canAssign });
  const { record, footer, canEdit } = detail;
  const [items, agent] = await Promise.all([
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameEn: true },
    }),
    prisma.agent.findUniqueOrThrow({
      where: { id: record.agentId },
      select: { name: true, code: true, payPerBiri: true },
    }),
  ]);

  const days = dayRows(record.weekStart, record.weekEnd);
  const entryByDate = new Map(detail.entries.map((e) => [e.entryDate.toISOString().slice(0, 10), e]));

  const msgKey = msg && msg in MSG ? (MSG[msg] as "entriesSaved") : null;
  const errKey = err && err in ERR ? (ERR[err] as "errQty") : null;

  const statusBadge = record.status === "closed"
    ? t("closed")
    : record.isFinal
      ? t("final")
      : t("draft");

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {record.registerBook ? (
            <Link href={`/registers/${bookId}`} className="text-sm text-muted-foreground hover:underline">
              ← {record.registerBook.name}
            </Link>
          ) : (
            // Bookless record (opened from the agent page): the way back is
            // the agent, not a book.
            <Link href={`/agents/${record.agentId}`} className="text-sm text-muted-foreground hover:underline">
              ← {agent.name}
            </Link>
          )}
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {t("sheetTitle")}{" "}
            <span className="font-mono text-xl text-primary">Sl. {record.recordCode}</span>
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("agentSection")}: <span className="font-medium text-foreground">{agent.name}</span> ({agent.code})
            {" · "}
            {t("weekLabel")}: {record.weekStart.toISOString().slice(0, 10)} → {record.weekEnd.toISOString().slice(0, 10)}
            {" · "}
            {t("payRate")}: {Number(agent.payPerBiri)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={record.status === "closed" ? "outline" : record.isFinal ? "default" : "secondary"}>
            {statusBadge}
          </Badge>
          <Badge variant="outline">
            {record.openingSource === "carry" ? t("openingCarry") : t("openingManual")}
          </Badge>
        </div>
      </div>

      {msgKey ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{t(msgKey)}</div>
      ) : null}
      {errKey ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t(errKey)}
        </div>
      ) : null}

      {/* Daily entries (the sheet's day rows) */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("dailyEntries")}</h2>
        </div>
        <DailyEntriesForm
          recordId={record.id}
          returnTo={`/registers/${bookId}/${recordId}`}
          days={days.map((d) => ({
            iso: d.toISOString().slice(0, 10),
            label: d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" }),
            net: entryByDate.get(d.toISOString().slice(0, 10))?.net ?? null,
            scrap: entryByDate.get(d.toISOString().slice(0, 10))?.scrap ?? null,
            total: entryByDate.get(d.toISOString().slice(0, 10))?.total ?? null,
            note: entryByDate.get(d.toISOString().slice(0, 10))?.note ?? null,
          }))}
          canEdit={canEdit && canEntry}
          labels={{
            date: t("colDate"),
            net: t("colNet"),
            scrap: t("colScrap"),
            total: t("colTotal"),
            note: t("fieldNote"),
            save: t("saveEntries"),
          }}
        />
      </section>

      {/* Movements */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("movementsSec")}</h2>
        </div>
        <div className="px-5 py-4">
          {detail.movements.length === 0 ? (
            <p className="mb-4 text-sm text-muted-foreground">{t("noMovements")}</p>
          ) : (
            <ul className="mb-4 divide-y divide-border/50">
              {detail.movements.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    <Badge variant="secondary" className="mr-2">
                      {t((KIND_LABEL[m.kind] ?? "kindOpening") as "kindOpening")}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">{m.stockItem.code}</span>{" "}
                    {m.stockItem.nameEn}
                  </span>
                  <span className="font-mono">{<Num value={m.quantity} />}</span>
                </li>
              ))}
            </ul>
          )}
          {canEdit && canEntry ? (
            <AddMovementForm recordId={record.id} returnTo={`/registers/${bookId}/${recordId}`} items={items} labels={{
              kind: t("movementKindLabel"), item: t("materialStock"), qty: t("colQty"),
              note: t("fieldNote"), add: t("addMovement"),
              kinds: {
                opening: t("kindOpening"), given: t("kindGiven"),
                received: t("kindReceived"), returned: t("kindReturned"),
              },
            }} />
          ) : null}
        </div>
      </section>

      {/* Payments */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("paymentsSec")}</h2>
        </div>
        <div className="px-5 py-4">
          {detail.payments.length === 0 ? (
            <p className="mb-4 text-sm text-muted-foreground">{t("noPayments")}</p>
          ) : (
            <ul className="mb-4 divide-y divide-border/50">
              {detail.payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    <Badge variant="secondary" className="mr-2">
                      {t((PAY_LABEL[p.kind] ?? "kindPayment") as "kindPayment")}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{p.paidOn.toISOString().slice(0, 10)}</span>
                  </span>
                  <span className="font-mono">₹{<Num value={p.amount} />}</span>
                </li>
              ))}
            </ul>
          )}
          {canEdit && canEntry ? (
            <AddPaymentForm recordId={record.id} returnTo={`/registers/${bookId}/${recordId}`} labels={{
              kind: t("paymentsSec"), amount: t("fieldAmount"), when: t("fieldWhen"), add: t("addPayment"),
              kinds: {
                pre_adv: t("kindPreAdv"), advance: t("kindAdvance"),
                payment: t("kindPayment"), a_c_pay: t("kindAcPay"),
              },
            }} />
          ) : null}
        </div>
      </section>

      {/* Live footer - the spreadsheet's totals block */}
      <section className="rounded-2xl border border-primary/40 bg-card p-5">
        <h2 className="mb-3 font-semibold">{t("footerTitle")}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat label={t("fNet")} value={<Num value={footer.netTotal} />} />
          <Stat label={t("fScrap")} value={<Num value={footer.scrapTotal} />} />
          <Stat label={t("fScrapPct")} value={<><Num value={footer.scrapPct} />%</>} />
          <Stat label={t("fHapta")} value={<>₹<Num value={footer.hapta} /></>} />
          <Stat label={t("fTotalPay")} value={<>₹<Num value={footer.totalPay} /></>} />
          <Stat
            label={t("fDue")}
            value={<>₹<Num value={footer.due} /></>}
            danger={footer.due < 0}
          />
        </div>

        {footer.materials.length > 0 ? (
          <table className="mt-5 w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-3">{t("fMaterial")}</th>
                <th className="py-2 pr-3 text-right">{t("fProvided")}</th>
                <th className="py-2 pr-3 text-right">{t("fExpense")}</th>
                <th className="py-2 text-right">{t("fBalance")}</th>
              </tr>
            </thead>
            <tbody>
              {footer.materials.map((m) => {
                const def = detail.materials.find((d) => d.stockItemId === m.stockItemId);
                return (
                  <tr key={m.stockItemId} className="border-b border-border/40 last:border-0">
                    <td className="py-2 pr-3 font-mono text-xs">{def?.code ?? m.stockItemId}</td>
                    <td className="py-2 pr-3 text-right font-mono">{<Num value={m.provided} />}</td>
                    <td className="py-2 pr-3 text-right font-mono">{<Num value={m.expense} />}</td>
                    <td className="py-2 text-right font-mono">{<Num value={m.balance} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </section>

      {/* Lifecycle actions */}
      {record.status !== "closed" ? (
        <RecordActions
          recordId={record.id}
          returnTo={`/registers/${bookId}/${recordId}`}
          canEdit={canEdit && canEntry}
          canClose={canClose && canEntry}
          isFinal={record.isFinal}
          labels={{
            saveFinal: t("saveFinal"),
            saveFinalTitle: t("saveFinalTitle"),
            saveFinalWarn: t("saveFinalWarn"),
            closeWeek: t("closeWeek"),
            closeTitle: t("closeWeek"),
            closeWarn: t("recordClosed"),
            reopen: t("reopen"),
          }}
        />
      ) : canAssign ? (
        <RecordActions
          recordId={record.id}
          returnTo={`/registers/${bookId}/${recordId}`}
          canEdit={false}
          canClose={false}
          isFinal
          reopenOnly
          labels={{
            saveFinal: t("saveFinal"),
            saveFinalTitle: t("saveFinalTitle"),
            saveFinalWarn: t("saveFinalWarn"),
            closeWeek: t("closeWeek"),
            closeTitle: t("closeWeek"),
            closeWarn: t("recordClosed"),
            reopen: t("reopen"),
          }}
        />
      ) : null}
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: React.ReactNode; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-1 text-lg font-semibold font-mono ${danger ? "text-destructive" : ""}`}>
        {value}
      </div>
    </div>
  );
}
