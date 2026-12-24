import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { Pagination } from "@/components";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { balanceEmptyText } from "@/lib/balance-empty";
import { balanceSetup, countMovements, listBalances, listMovements } from "@/server/stock/movements";
import { countPurchaseReceipts, listPurchaseReceipts, listReceiptReturnState } from "@/server/stock/purchases";
import { listBatches, listRecipes, listRevertedBatchIds } from "@/server/stock/recipes";
import type { StockMovementKind } from "@/generated/prisma/client";

import { RawTabs } from "./tabs";
import { parseRawTab } from "./tab-config";
import { BalancePanel } from "./balance-panel";
import { AdjustmentPanel } from "./adjustment-panel";
import { PurchasePanel, type ReturnView } from "./purchase-panel";
import { BlendPanel } from "./blend-panel";
import { LEDGER_KINDS, LedgerPanel, type LedgerFilters } from "./ledger-panel";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Raw Material (stock split 2026-12-17, tabs 2026-12-18): ONE menu
 * with five URL-synced tabs (?tab=) - balances, adjustments, purchases
 * (+ returns), blends (+ run/revert) and the full filtered ledger. The
 * server renders exactly the active tab and fetches only what it needs;
 * every panel keeps its own permission gate.
 */
const RAW_KINDS = ["raw", "blend", "packaging_material"] as const;

/** Movement kinds the Adjustment / Purchase mini-ledgers show. */
const ADJUSTMENT_KINDS: StockMovementKind[] = ["opening", "adjustment", "return"];
const PURCHASE_KINDS: StockMovementKind[] = ["purchase", "purchase_return"];

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  inactive: "errInactive",
  bad_kind: "errBadKind",
  date: "errDate",
  image: "errImage",
  too_much: "errTooMuch",
  already_reverted: "errAlreadyReverted",
  not_active: "errNotActive",
  output: "errBatchOutput",
  item: "errBadItem",
};

type Sp = {
  msg?: string;
  err?: string;
  page?: string;
  rpage?: string;
  bpage?: string;
  tab?: string;
  return?: string;
  fitem?: string;
  fwh?: string;
  fkind?: string;
  ffrom?: string;
  fto?: string;
  q?: string;
};

/** Single value out of a search param (Next may hand back an array). */
function str(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** `YYYY-MM-DD` → Date; `end` pushes it to the end of that day. */
function parseDay(v: string, end: boolean): Date | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return undefined;
  if (end) d.setHours(23, 59, 59, 999);
  return d;
}

const ITEM_SELECT = {
  id: true,
  code: true,
  nameEn: true,
  uomId: true,
  kind: true,
} as const;
const ITEM_ORDER = { orderBy: { code: "asc" as const }, where: { deletedAt: null, isActive: true }, select: ITEM_SELECT };
const WH_SELECT = { orderBy: { code: "asc" as const }, where: { isActive: true }, select: { id: true, code: true } } as const;

export default async function RawMaterialPage({
  searchParams,
}: {
  searchParams: Promise<Sp>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const tab = parseRawTab(str(sp.tab));
  const { msg, err } = sp;

  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canWrite, canPurchase, canBatch] = await Promise.all([
    hasPermission(userId, "stock.write"),
    hasPermission(userId, "stock.purchase"),
    hasPermission(userId, "production.batch_write"),
  ]);

  let panel: ReactNode = null;

  if (tab === "balance") {
    // Default tab: balances only - the full ledger lives on ?tab=ledger.
    const allRows = await listBalances();
    const rows = allRows.filter((r) => (RAW_KINDS as readonly string[]).includes(r.kind));
    // Say which cause applies when empty: no warehouse, no items at all, or
    // items that are none of raw/blend/packaging material (2026-12-24).
    const setup = await balanceSetup(RAW_KINDS);
    panel = (
      <BalancePanel
        rows={rows}
        empty={balanceEmptyText(setup, {
          warehouse: t("noWarehouse"),
          none: t("noBalances"),
          kind: t("noItemsOfKind", { kind: t("kindRaw") }),
        })}
      />
    );
  } else if (tab === "adjustment") {
    const page = pageNum(sp);
    const [items, warehouses, uoms, edges, allRows, movements, total] = await Promise.all([
      prisma.stockItem.findMany(ITEM_ORDER),
      prisma.warehouse.findMany(WH_SELECT),
      prisma.uom.findMany({ orderBy: { code: "asc" }, select: { id: true, code: true } }),
      prisma.uomConversion.findMany({
        select: { stockItemId: true, fromUomId: true, toUomId: true, factor: true },
      }),
      listBalances(),
      listMovements({ kinds: ADJUSTMENT_KINDS, take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements({ kinds: ADJUSTMENT_KINDS }),
    ]);
    const rawItems = items.filter((i) => (RAW_KINDS as readonly string[]).includes(i.kind));
    const formItems = rawItems.length > 0 ? rawItems : items;

    const balances: Record<string, number> = {};
    for (const r of allRows) {
      if ((RAW_KINDS as readonly string[]).includes(r.kind)) {
        balances[`${r.stockItemId}>${r.warehouseId}`] = r.quantity;
      }
    }

    panel = (
      <AdjustmentPanel
        items={formItems}
        warehouses={warehouses}
        uoms={uoms}
        edges={edges.map((e) => ({
          stockItemId: e.stockItemId,
          fromUomId: e.fromUomId,
          toUomId: e.toUomId,
          factor: Number(e.factor),
        }))}
        balances={balances}
        movements={movements}
        footer={<Pagination page={page} total={total} pageSize={PAGE_SIZE} params={sp} />}
        canWrite={canWrite}
      />
    );
  } else if (tab === "purchase") {
    const page = pageNum(sp);
    const rpage = pageNum(sp, "rpage");
    const [items, warehouses, uoms, receipts, receiptTotal, movements, total] = await Promise.all([
      prisma.stockItem.findMany(ITEM_ORDER),
      prisma.warehouse.findMany(WH_SELECT),
      prisma.uom.findMany({ orderBy: { code: "asc" }, select: { id: true, code: true } }),
      listPurchaseReceipts(PAGE_SIZE, skipFor(rpage)),
      countPurchaseReceipts(),
      listMovements({ kinds: PURCHASE_KINDS, take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements({ kinds: PURCHASE_KINDS }),
    ]);
    const rawItems = items.filter((i) => (RAW_KINDS as readonly string[]).includes(i.kind));
    const formItems = rawItems.length > 0 ? rawItems : items;

    // ?return=<receiptId> opens that receipt's return form.
    let returnView: ReturnView | null = null;
    const returnId = str(sp.return);
    if (returnId) {
      const receipt = await prisma.purchaseReceipt.findUnique({
        where: { id: returnId },
        select: { id: true, supplier: true, receiptDate: true },
      });
      if (receipt) {
        const lines = await listReceiptReturnState(returnId);
        if (lines.length > 0) returnView = { receipt, lines };
      }
    }

    panel = (
      <PurchasePanel
        items={formItems}
        warehouses={warehouses}
        uoms={uoms}
        canPurchase={canPurchase}
        receipts={receipts}
        receiptTotal={receiptTotal}
        rpage={rpage}
        sp={sp}
        returnView={returnView}
        movements={movements}
        footer={<Pagination page={page} total={total} pageSize={PAGE_SIZE} params={sp} />}
      />
    );
  } else if (tab === "blend") {
    const bpage = pageNum(sp, "bpage");
    const [recipes, warehouses, batches, batchTotal, revertedIds, allRows] = await Promise.all([
      listRecipes(),
      prisma.warehouse.findMany(WH_SELECT),
      listBatches(PAGE_SIZE, skipFor(bpage)),
      prisma.productionBatch.count(),
      listRevertedBatchIds(),
      listBalances(),
    ]);

    // ONE query for every movement of the batches on this page: the batch's
    // own mix_out/mix_in rows plus its revert, grouped per batch.
    const batchIds = batches.map((b) => b.id);
    const batchMoves = batchIds.length
      ? await listMovements({ refTypes: ["batch", "batch_revert"], refIdIn: batchIds, take: 500 })
      : [];
    const movementsByBatch = new Map<string, typeof batchMoves>();
    for (const m of batchMoves) {
      if (!m.refId) continue;
      const list = movementsByBatch.get(m.refId);
      if (list) list.push(m);
      else movementsByBatch.set(m.refId, [m]);
    }
    // Oldest first; within one batch post every row shares a timestamp, so
    // the kind rank keeps the raws-consumed rows above the blend credit.
    const rank = (m: (typeof batchMoves)[number]) =>
      m.kind === "mix_out" ? 0 : m.kind === "mix_in" ? 1 : 2;
    for (const list of movementsByBatch.values()) {
      list.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || rank(a) - rank(b));
    }

    const balances: Record<string, number> = {};
    for (const r of allRows) {
      if ((RAW_KINDS as readonly string[]).includes(r.kind)) {
        balances[`${r.stockItemId}>${r.warehouseId}`] = r.quantity;
      }
    }

    panel = (
      <BlendPanel
        recipes={recipes}
        warehouses={warehouses}
        balances={balances}
        batches={batches}
        batchTotal={batchTotal}
        bpage={bpage}
        sp={sp}
        revertedIds={revertedIds}
        movementsByBatch={movementsByBatch}
        canBatch={canBatch}
      />
    );
  } else {
    // Ledger tab: this menu's kinds, narrowed by the filter bar.
    const page = pageNum(sp);
    const fkindRaw = str(sp.fkind);
    const fkind = (LEDGER_KINDS as readonly string[]).includes(fkindRaw)
      ? (fkindRaw as StockMovementKind)
      : "";
    const filters: LedgerFilters = {
      fitem: str(sp.fitem),
      fwh: str(sp.fwh),
      fkind: fkindRaw,
      ffrom: str(sp.ffrom),
      fto: str(sp.fto),
      q: str(sp.q).trim(),
    };
    const where = {
      ...(fkind ? { kind: fkind } : { kinds: [...LEDGER_KINDS] as StockMovementKind[] }),
      ...(filters.fitem ? { stockItemId: filters.fitem } : {}),
      ...(filters.fwh ? { warehouseId: filters.fwh } : {}),
      ...(parseDay(filters.ffrom, false) ? { from: parseDay(filters.ffrom, false) } : {}),
      ...(parseDay(filters.fto, true) ? { to: parseDay(filters.fto, true) } : {}),
      ...(filters.q ? { q: filters.q } : {}),
    };
    const [items, warehouses, movements, total] = await Promise.all([
      prisma.stockItem.findMany(ITEM_ORDER),
      prisma.warehouse.findMany(WH_SELECT),
      listMovements({ ...where, take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements(where),
    ]);

    panel = (
      <LedgerPanel
        items={items}
        warehouses={warehouses}
        filters={filters}
        movements={movements}
        footer={<Pagination page={page} total={total} pageSize={PAGE_SIZE} params={sp} />}
      />
    );
  }

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText =
    msg === "created"
      ? t("movementCreated")
      : msg === "purchased"
        ? t("purchaseCreated")
        : msg === "returned"
          ? t("returnCreated")
          : msg === "mixed"
            ? t("mixed")
            : msg === "reverted"
              ? t("revertCreated")
              : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("rawTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("rawSubtitle")}</p>
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      <RawTabs
        tab={tab}
        labels={{
          balance: t("tabBalance"),
          adjustment: t("tabAdjustment"),
          purchase: t("tabPurchase"),
          blend: t("tabBlend"),
          ledger: t("tabLedger"),
        }}
      />

      {panel}
    </div>
  );
}
