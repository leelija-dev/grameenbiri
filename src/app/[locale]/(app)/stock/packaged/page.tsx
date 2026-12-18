import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countMovements, listBalances, listMovements } from "@/server/stock/movements";
import {
  countBatchReceipts,
  listBatchReceipts,
  listReceiptMovements,
} from "@/server/stock/batch-receipts";
import { listOpenAssignments, listPackagingAgents } from "@/server/stock/assignments";

import { PackagingAgentDialog } from "../agent-biri/packaging-agent-dialog";
import { BatchReceiptForm } from "./batch-receipt-form";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Packaged Product (stock split 2026-12-17): the end of the
 * pipeline. Record a batch of finished product received back from a
 * packaging agent (IN, from_packaging) and see the balances of the packaged
 * items. Linking an open assignment closes it in the same transaction.
 */
const BRAND_KINDS = ["brand"] as const;
const LEDGER_KINDS = ["from_packaging"] as const;

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  date: "errDate",
  not_found: "errNotFound",
  not_open: "errNotOpen",
};

type Move = { kind: string; quantity: number; code: string };

/** Collapse a receipt's movements into "+180 E2E-PACKET" lines. */
function stockLines(moves: Move[]): { sign: "+" | "-"; code: string; qty: number }[] {
  const grouped = new Map<string, { sign: "+" | "-"; code: string; qty: number }>();
  for (const m of moves) {
    const sign = m.kind === "to_packaging" ? "-" : "+";
    const key = `${sign}${m.code}`;
    const current = grouped.get(key);
    if (current) current.qty += m.quantity;
    else grouped.set(key, { sign, code: m.code, qty: m.quantity });
  }
  return [...grouped.values()];
}

export default async function PackagedProductPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string; bpage?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const bpage = pageNum(sp, "bpage");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canReceive, canManageAgents] = await Promise.all([
    hasPermission(userId, "stock.receive"),
    hasPermission(userId, "agent.manage"),
  ]);

  const [items, warehouses, agents, openAssignments, receipts, receiptTotal, movements, movementTotal] =
    await Promise.all([
      prisma.stockItem.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { code: "asc" },
        select: { id: true, code: true, nameEn: true, uomId: true, kind: true },
      }),
      prisma.warehouse.findMany({
        where: { isActive: true },
        orderBy: { code: "asc" },
        select: { id: true, code: true },
      }),
      listPackagingAgents(),
      listOpenAssignments(),
      listBatchReceipts(PAGE_SIZE, skipFor(bpage)),
      countBatchReceipts(),
      listMovements({ kinds: [...LEDGER_KINDS], take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements({ kinds: [...LEDGER_KINDS] }),
    ]);

  // The form offers packaged items; a database that has no `brand` item yet
  // still gets a usable form (finished -> anything) rather than a dead select.
  const brandItems = items.filter((i) => (BRAND_KINDS as readonly string[]).includes(i.kind));
  const finishedItems = items.filter((i) => i.kind === "finished");
  const formItems =
    brandItems.length > 0 ? brandItems : finishedItems.length > 0 ? finishedItems : items;

  // Balances of the packaged items this menu owns.
  const allRows = await listBalances();
  const balanceRows = allRows.filter((r) => (BRAND_KINDS as readonly string[]).includes(r.kind));

  // What each receipt moved, one query for the whole page (refType/refId join).
  const movementRows = await listReceiptMovements(receipts.map((r) => r.id));
  const movesByReceipt = new Map<string, Move[]>();
  for (const m of movementRows) {
    if (!m.refId) continue;
    const list = movesByReceipt.get(m.refId) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity), code: m.stockItem.code });
    movesByReceipt.set(m.refId, list);
  }
  const renderStock = (receiptId: string) => {
    const lines = stockLines(movesByReceipt.get(receiptId) ?? []);
    if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
    return (
      <ul className="flex flex-col gap-0.5 font-mono">
        {lines.map((line) => (
          <li key={`${line.sign}${line.code}`}>
            {line.sign}
            <Num value={line.qty} /> {line.code}
          </li>
        ))}
      </ul>
    );
  };

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText =
    msg === "received"
      ? t("batchReceived")
      : msg === "agentCreated"
        ? t("packagingAgentCreated")
        : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("packagedTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("packagedSubtitle")}</p>
        </div>
        {canManageAgents ? <PackagingAgentDialog returnTo="/stock/packaged" /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* --- balances of packaged items ----------------------------------- */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("packagedBalances")}</h2>
        </div>
        {balanceRows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noBalances")}</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {balanceRows.map((r) => (
              <li
                key={`${r.stockItemId}>${r.warehouseId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
              >
                <span>
                  <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                  <span className="font-medium">{r.itemNameEn}</span>{" "}
                  <span className="text-xs text-muted-foreground">· {r.warehouseCode}</span>
                </span>
                <span className="font-mono">
                  <Num value={r.quantity} />{" "}
                  <span className="text-xs text-muted-foreground">{r.uomCode}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* --- batch receipt ------------------------------------------------ */}
      {canReceive && formItems.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("batchSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("batchSectionHint")}</p>
          </div>
          <BatchReceiptForm
            items={formItems}
            warehouses={warehouses}
            agents={agents}
            assignments={openAssignments.map((a) => ({
              id: a.id,
              label: `${a.packagingAgent.code} · ${a.stockItem.code} · ${Number(a.quantity)}`,
            }))}
            defaultItemId={formItems[0]?.id}
          />
        </section>
      ) : null}

      {/* --- receipts ----------------------------------------------------- */}
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{t("batchListTitle")}</h2>
        {receipts.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
            {t("noBatchReceipts")}
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">{t("colWhen")}</th>
                    <th className="px-4 py-3">{t("fieldBatchNo")}</th>
                    <th className="px-4 py-3">{t("fieldPackagingAgent")}</th>
                    <th className="px-4 py-3">{t("colItem")}</th>
                    <th className="px-4 py-3 text-right">{t("colQty")}</th>
                    <th className="px-4 py-3">{t("colStockMove")}</th>
                    <th className="px-4 py-3">{t("colNote")}</th>
                  </tr>
                </thead>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.id} className="border-b border-border/50 last:border-0">
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                        {r.entryDate.toISOString().slice(0, 10)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{r.batchNo ?? "—"}</td>
                      <td className="px-4 py-2.5">
                        {r.packagingAgent ? (
                          <>
                            <span className="font-mono text-xs text-muted-foreground">
                              {r.packagingAgent.code}
                            </span>{" "}
                            {r.packagingAgent.name}
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs text-muted-foreground">
                          {r.stockItem.code}
                        </span>{" "}
                        {r.stockItem.nameEn}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <Num value={Number(r.quantity)} />{" "}
                        <span className="text-xs text-muted-foreground">{r.stockItem.uom.code}</span>
                      </td>
                      <td className="px-4 py-2.5 text-xs">{renderStock(r.id)}</td>
                      <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                        {r.note ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-3 md:hidden">
              {receipts.map((r) => (
                <MobileCard
                  key={r.id}
                  title={r.batchNo ?? r.entryDate.toISOString().slice(0, 10)}
                  meta={<span className="font-mono">{r.stockItem.code}</span>}
                  badge={
                    r.assignment?.status === "completed" ? (
                      <Badge variant="outline">{t("statusCompleted")}</Badge>
                    ) : undefined
                  }
                  fields={[
                    {
                      label: t("colWhen"),
                      value: (
                        <span className="text-xs font-normal text-muted-foreground">
                          {r.entryDate.toISOString().slice(0, 10)}
                        </span>
                      ),
                    },
                    {
                      label: t("fieldPackagingAgent"),
                      value: r.packagingAgent?.name ?? "—",
                    },
                    {
                      label: t("colQty"),
                      value: (
                        <>
                          <Num value={Number(r.quantity)} />{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            {r.stockItem.uom.code}
                          </span>
                        </>
                      ),
                    },
                    { label: t("colStockMove"), value: renderStock(r.id), full: true },
                    { label: t("colNote"), value: r.note ?? "—", full: true },
                  ]}
                />
              ))}
            </ul>
            <Pagination page={bpage} total={receiptTotal} pageSize={PAGE_SIZE} params={sp} param="bpage" />
          </>
        )}
      </section>

      {/* --- ledger ------------------------------------------------------- */}
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{t("ledgerTitle")}</h2>
        <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3">{t("colWhen")}</th>
                <th className="px-4 py-3">{t("colType")}</th>
                <th className="px-4 py-3">{t("colItem")}</th>
                <th className="px-4 py-3">{t("colWarehouse")}</th>
                <th className="px-4 py-3 text-right">{t("colQty")}</th>
                <th className="px-4 py-3">{t("colBy")}</th>
                <th className="px-4 py-3">{t("colNote")}</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className="border-b border-border/50 last:border-0">
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                    {m.occurredAt.toLocaleDateString()}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge variant="secondary">{t("kindFromPackaging")}</Badge>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-xs text-muted-foreground">{m.stockItem.code}</span>{" "}
                    {m.stockItem.nameEn}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs">{m.warehouse.code}</td>
                  <td className="px-4 py-2.5 text-right font-mono">
                    <Num value={Number(m.quantity)} />{" "}
                    <span className="text-xs text-muted-foreground">{m.stockItem.uom.code}</span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{m.enteredBy?.name ?? "—"}</td>
                  <td className="max-w-40 truncate px-4 py-2.5 text-xs text-muted-foreground">
                    {m.note ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {movements.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
            {t("noMovements")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3 md:hidden">
            {movements.map((m) => (
              <MobileCard
                key={m.id}
                title={m.stockItem.nameEn}
                meta={<span className="font-mono">{m.stockItem.code}</span>}
                badge={<Badge variant="secondary">{t("kindFromPackaging")}</Badge>}
                fields={[
                  {
                    label: t("colWhen"),
                    value: (
                      <span className="text-xs font-normal text-muted-foreground">
                        {m.occurredAt.toLocaleDateString()}
                      </span>
                    ),
                  },
                  {
                    label: t("colWarehouse"),
                    value: <span className="font-mono">{m.warehouse.code}</span>,
                  },
                  {
                    label: t("colQty"),
                    value: (
                      <>
                        <Num value={Number(m.quantity)} />{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {m.stockItem.uom.code}
                        </span>
                      </>
                    ),
                  },
                  { label: t("colNote"), value: m.note ?? "—", full: true },
                ]}
              />
            ))}
          </ul>
        )}

        <Pagination page={page} total={movementTotal} pageSize={PAGE_SIZE} params={sp} />
      </section>
    </div>
  );
}
