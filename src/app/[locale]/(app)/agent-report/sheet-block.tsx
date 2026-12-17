import { getLocale, getTranslations } from "next-intl/server";

import { Badge } from "@/components";
import { Num } from "@/components/num";
import type {
  AgentReport,
  SheetBlock,
  SheetKind,
  SheetMovement,
  SheetPayment,
} from "@/server/reports/agent-sheets";

/**
 * One week of the agent report, styled like the client's spreadsheet: dark
 * header rows, one column per material, a মোট row and the footer block
 * (ইজলা / ছাঁটি% / খরচ / DUE / জের). Read-only - everything comes from
 * buildAgentReport(), so the page can never disagree with the export.
 *
 * Server component: no client JS beyond the Num digit formatter.
 */

const KIND_KEY: Record<SheetKind, string> = {
  opening: "kindOpening",
  given: "kindGiven",
  received: "kindReceived",
  returned: "kindReturned",
};

const PAY_KEY: Record<SheetPayment["kind"], string> = {
  pre_adv: "kindPreAdv",
  advance: "kindAdvance",
  payment: "kindPayment",
  a_c_pay: "kindAcPay",
};

const CELL = "border border-border px-2 py-1.5 align-top";
const HEAD_CELL = "border border-primary-foreground/20 px-2 py-1.5 text-xs font-semibold";

export async function SheetBlockView({
  block,
  materials,
  agentName,
}: {
  block: SheetBlock;
  materials: AgentReport["materials"];
  agentName: string;
}) {
  const t = await getTranslations("AgentReport");
  const tr = await getTranslations("Registers");
  const locale = await getLocale();

  const materialIds = new Set(materials.map((m) => m.stockItemId));
  const kindLabel = (kind: SheetKind) => tr(KIND_KEY[kind] as "kindOpening");
  const payLabel = (kind: SheetPayment["kind"]) => tr(PAY_KEY[kind] as "kindPayment");
  const materialName = (m: AgentReport["materials"][number]) =>
    locale === "en" ? m.nameEn : m.nameBn;

  /** Stacked movement lines; non-routine kinds get a small label. */
  const movementLines = (mvs: SheetMovement[], row: "opening" | "day") =>
    mvs.length === 0 ? null : (
      <ul className="flex flex-col gap-0.5">
        {mvs.map((mv, i) => (
          <li key={`${mv.iso}-${i}`} className="whitespace-nowrap font-mono text-xs">
            <Num value={mv.qty} />
            {(row === "opening" ? mv.kind !== "opening" : mv.kind !== "received") ? (
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                {kindLabel(mv.kind)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    );

  const paymentLines = (pays: SheetPayment[]) =>
    pays.length === 0 ? null : (
      <ul className="flex flex-col gap-0.5">
        {pays.map((p, i) => (
          <li key={`${p.iso}-${i}`} className="whitespace-nowrap text-xs">
            <span className="text-muted-foreground">{payLabel(p.kind)}</span>{" "}
            <span className="font-mono">
              <Num value={p.amount} />
            </span>
          </li>
        ))}
      </ul>
    );

  /**
   * Remarks: entry/movement/payment notes plus movements that have no
   * material column of their own (spelled out with their item code).
   */
  const remarks = (parts: (string | null | undefined)[], orphans: SheetMovement[]) => {
    const texts = parts.filter((p): p is string => Boolean(p));
    const stray = orphans.filter((mv) => !materialIds.has(mv.stockItemId));
    if (texts.length === 0 && stray.length === 0) return null;
    return (
      <span className="text-xs text-muted-foreground">
        {texts.join(" · ")}
        {stray.map((mv, i) => (
          <span key={`${mv.iso}-${i}`}>
            {i > 0 || texts.length > 0 ? " · " : null}
            {mv.code} <Num value={mv.qty} /> ({kindLabel(mv.kind)})
          </span>
        ))}
      </span>
    );
  };

  // "carry-forward" is the automatic note on every carried opening - the
  // block header already shows the opening source, so it is noise here.
  const openingNotes = block.openingMovements.map((mv) =>
    mv.note && mv.note !== "carry-forward" ? mv.note : null,
  );

  const statusBadge =
    block.status === "closed" ? (
      <Badge variant="outline">{tr("closed")}</Badge>
    ) : block.isFinal ? (
      <Badge variant="default">{tr("final")}</Badge>
    ) : (
      <Badge variant="secondary">{tr("draft")}</Badge>
    );

  const dueNegative = block.footer.due < 0;

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      {/* Block header: the spreadsheet's "Sl. No." row, plus week + status */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <span className="font-mono text-base font-semibold text-primary">
          Sl. {block.recordCode}
        </span>
        <span className="text-sm text-muted-foreground">
          {block.weekStart} → {block.weekEnd}
        </span>
        {statusBadge}
        <Badge variant="outline">
          {block.openingSource === "carry" ? tr("openingCarry") : tr("openingManual")}
        </Badge>
        {block.partial ? <Badge variant="secondary">{t("partial")}</Badge> : null}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-sm">
          <thead>
            <tr className="bg-primary text-primary-foreground">
              <th className={`${HEAD_CELL} w-28 text-left`}> </th>
              <th className={`${HEAD_CELL} text-center`} colSpan={3}>
                {t("colName")}: {agentName}
              </th>
              <th className={`${HEAD_CELL} text-center`}> </th>
              {materials.map((m) => (
                <th key={m.stockItemId} className={`${HEAD_CELL} text-center`}>
                  {materialName(m)} ({m.uomCode})
                </th>
              ))}
              <th className={`${HEAD_CELL} text-center`}>{t("colMoney")}</th>
              <th className={`${HEAD_CELL} text-center`}>{t("colRemarks")}</th>
            </tr>
            <tr className="bg-primary text-primary-foreground">
              <th className={`${HEAD_CELL} text-left`}>{tr("colDate")}</th>
              <th className={`${HEAD_CELL} text-right`}>{tr("colNet")}</th>
              <th className={`${HEAD_CELL} text-right`}>{tr("colScrap")}</th>
              <th className={`${HEAD_CELL} text-right`}>{tr("colTotal")}</th>
              <th className={HEAD_CELL}> </th>
              {materials.map((m) => (
                <th key={m.stockItemId} className={HEAD_CELL}>
                  {" "}
                </th>
              ))}
              <th className={HEAD_CELL}> </th>
              <th className={HEAD_CELL}> </th>
            </tr>
          </thead>

          <tbody>
            {/* Opening: carry-forward (+ anything dated outside the range) */}
            <tr className="bg-muted/50">
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={`${CELL} whitespace-nowrap text-xs font-medium`}>
                {tr("kindOpening")}
              </td>
              {materials.map((m) => (
                <td key={m.stockItemId} className={`${CELL} text-right`}>
                  {movementLines(
                    block.openingMovements.filter((mv) => mv.stockItemId === m.stockItemId),
                    "opening",
                  )}
                </td>
              ))}
              <td className={CELL}>{paymentLines(block.openingPayments)}</td>
              <td className={CELL}>
                {remarks(
                  [...openingNotes, ...block.openingPayments.map((p) => p.note)],
                  block.openingMovements,
                )}
              </td>
            </tr>

            {/* Visible days (empty days are skipped, like the spreadsheet) */}
            {block.days.map((d) => (
              <tr key={d.iso}>
                <td className={`${CELL} whitespace-nowrap font-mono text-xs`}>{d.label}</td>
                <td className={`${CELL} text-right font-mono`}>
                  {d.net === null || d.net === 0 ? null : <Num value={d.net} />}
                </td>
                <td className={`${CELL} text-right font-mono`}>
                  {d.scrap === null || d.scrap === 0 ? null : <Num value={d.scrap} />}
                </td>
                <td className={`${CELL} text-right font-mono`}>
                  {d.total === null || d.total === 0 ? null : <Num value={d.total} />}
                </td>
                <td className={CELL}> </td>
                {materials.map((m) => (
                  <td key={m.stockItemId} className={`${CELL} text-right`}>
                    {movementLines(
                      d.movements.filter((mv) => mv.stockItemId === m.stockItemId),
                      "day",
                    )}
                  </td>
                ))}
                <td className={CELL}>{paymentLines(d.payments)}</td>
                <td className={CELL}>
                  {remarks(
                    [d.note, ...d.movements.map((mv) => mv.note), ...d.payments.map((p) => p.note)],
                    d.movements,
                  )}
                </td>
              </tr>
            ))}

            {/* Payments dated after the range - shown with their date */}
            {block.trailingPayments.map((p, i) => (
              <tr key={`trailing-${i}`}>
                <td className={`${CELL} whitespace-nowrap font-mono text-xs`}>{p.label}</td>
                <td className={CELL}> </td>
                <td className={CELL}> </td>
                <td className={CELL}> </td>
                <td className={CELL}> </td>
                {materials.map((m) => (
                  <td key={m.stockItemId} className={CELL}>
                    {" "}
                  </td>
                ))}
                <td className={CELL}>{paymentLines([p])}</td>
                <td className={CELL}>{remarks([p.note], [])}</td>
              </tr>
            ))}

            {/* মোট: visible sums; material totals are the register's provided */}
            <tr className="bg-muted font-semibold">
              <td className={`${CELL} whitespace-nowrap text-xs`}>{t("rowTotal")}</td>
              <td className={`${CELL} text-right font-mono`}>
                <Num value={block.totals.net} />
              </td>
              <td className={`${CELL} text-right font-mono`}>
                <Num value={block.totals.scrap} />
              </td>
              <td className={`${CELL} text-right font-mono`}>
                <Num value={block.totals.total} />
              </td>
              <td className={`${CELL} text-center`}>×</td>
              {materials.map((m, i) => (
                <td key={m.stockItemId} className={`${CELL} text-right font-mono`}>
                  <Num value={block.footer.materials[i]?.provided ?? 0} />
                </td>
              ))}
              <td className={`${CELL} whitespace-nowrap text-xs`}>
                {tr("fTotalPay")}: <span className="font-mono"><Num value={block.footer.totalPay} /></span>
              </td>
              <td className={CELL}> </td>
            </tr>

            {/* Footer row 1: ইজলা / ছাঁটি% / খরচ / DUE-or-ADV */}
            <tr className="bg-primary/10">
              <td className={`${CELL} whitespace-nowrap text-xs font-semibold`}>{t("rowIjla")}</td>
              <td className={`${CELL} text-right font-mono font-semibold`}>
                <Num value={block.footer.hapta} />
              </td>
              <td className={`${CELL} whitespace-nowrap text-xs`}>{tr("fScrapPct")}</td>
              <td className={`${CELL} text-right font-mono`}>
                <Num value={block.footer.scrapPct} />%
              </td>
              <td className={`${CELL} whitespace-nowrap text-xs`}>{tr("fExpense")}</td>
              {materials.map((m, i) => (
                <td key={m.stockItemId} className={`${CELL} text-right font-mono`}>
                  <Num value={block.footer.materials[i]?.expense ?? 0} />
                </td>
              ))}
              <td
                className={`${CELL} whitespace-nowrap text-xs font-semibold ${
                  dueNegative ? "bg-destructive/15 text-destructive" : "bg-success/15 text-success"
                }`}
              >
                {dueNegative ? "DUE:" : "ADV.:"}{" "}
                <span className="font-mono">
                  <Num value={block.footer.due} />
                </span>
              </td>
              <td className={CELL}> </td>
            </tr>

            {/* Footer row 2: জের per material */}
            <tr className="bg-primary/10">
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={CELL}> </td>
              <td className={`${CELL} whitespace-nowrap text-xs`}>{tr("fBalance")}</td>
              {materials.map((m, i) => (
                <td key={m.stockItemId} className={`${CELL} text-right font-mono`}>
                  <Num value={block.footer.materials[i]?.balance ?? 0} />
                </td>
              ))}
              <td className={CELL}> </td>
              <td className={CELL}> </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
