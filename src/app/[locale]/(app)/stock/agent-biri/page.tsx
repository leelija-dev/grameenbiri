import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { BalanceCard } from "@/components/stock/balance-card";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { balanceEmptyText } from "@/lib/balance-empty";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { balanceSetup, countMovements, listBalances, listMovements } from "@/server/stock/movements";
import {
  countAssignments,
  listAssignments,
  listPackagingAgents,
} from "@/server/stock/assignments";

import { parseBiriTab, type BiriTab } from "./tab-config";
import { BiriTabs } from "./tabs";
import { AssignPanel } from "./assign-panel";
import { LedgerPanel } from "./ledger-panel";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Agent Biri (stock split 2026-12-17, tabs 2026-12-21): the middle
 * stage of the pipeline, split into URL-synced tabs like Raw Material - the
 * server renders exactly ONE panel and fetches only what it needs:
 *
 *   balance (default)  finished-biri balances
 *   assign             one hand-over form + who-holds-what, filtered
 *   ledger             every movement of this menu behind the filter bar
 *
 * There is deliberately NO receive tab (client request 2026-12-21): biri
 * flows through this menu without a home warehouse, and the agent
 * statement's daily entries post the `biri_received` inflows themselves
 * (registers/records.ts), which is what keeps these balances current.
 *
 * Each action tab follows the raw/agent-page shape: form on top, filtered,
 * paginated history below. Packaging agents are managed from their own menu
 * (client request 2026-12-22) - this header no longer quick-creates them.
 */
const BIRI_KINDS = ["finished"] as const;
const LEDGER_KINDS = ["biri_received", "to_packaging"] as const;

const KIND_FILTERS = ["biri_received", "to_packaging"] as const;
const STATUS_FILTERS = ["open", "completed"] as const;

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  inactive: "errInactive",
  not_found: "errNotFound",
  not_open: "errNotOpen",
  dup: "errDup",
  bad_input: "errBadInput",
};

type Sp = {
  msg?: string;
  err?: string;
  tab?: string;
  page?: string;
  apage?: string;
  fitem?: string;
  fwh?: string;
  fkind?: string;
  fagent?: string;
  fstatus?: string;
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

/**
 * This tab's URL carrying its current filters - where Clear drops to (no
 * filters) and where a save lands (`returnTo`, filters kept, pager left off
 * so the fresh row shows at the top of page 1).
 */
function viewHref(tab: BiriTab, filters: Record<string, string | undefined>): string {
  const p = new URLSearchParams({ tab });
  for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
  return `/stock/agent-biri?${p.toString()}`;
}

const ITEM_SELECT = {
  id: true,
  code: true,
  nameEn: true,
  uomId: true,
  kind: true,
} as const;
const ITEM_ORDER = {
  orderBy: { code: "asc" as const },
  where: { deletedAt: null, isActive: true },
  select: ITEM_SELECT,
} as const;
const WH_SELECT = {
  orderBy: { code: "asc" as const },
  where: { isActive: true },
  select: { id: true, code: true },
} as const;

export default async function AgentBiriPage({
  searchParams,
}: {
  searchParams: Promise<Sp>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const tab = parseBiriTab(str(sp.tab));
  const { msg, err } = sp;

  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canAssign = await hasPermission(userId, "stock.assign");

  // Filters drop away with Clear; the tab itself always rides along.
  const clearHref = viewHref(tab, {});

  let panel: ReactNode = null;

  if (tab === "balance") {
    const allRows = await listBalances();
    const rows = allRows.filter((r) => (BIRI_KINDS as readonly string[]).includes(r.kind));
    // Name the real reason when empty: a warehouse can be missing, or no
    // FINISHED item can exist while other kinds do (live finding 2026-12-24).
    const setup = await balanceSetup(BIRI_KINDS);
    panel = (
      <BalanceCard
        title={t("agentBiriBalances")}
        rows={rows}
        empty={balanceEmptyText(setup, {
          warehouse: t("noWarehouse"),
          none: t("noBalances"),
          kind: t("noItemsOfKind", { kind: t("kindFinished") }),
        })}
      />
    );
  } else if (tab === "assign") {
    const apage = pageNum(sp, "apage");
    const fagent = str(sp.fagent);
    const fstatusRaw = str(sp.fstatus);
    const fstatus = (STATUS_FILTERS as readonly string[]).includes(fstatusRaw)
      ? (fstatusRaw as "open" | "completed")
      : "";
    const ffrom = str(sp.ffrom);
    const fto = str(sp.fto);
    const q = str(sp.q).trim();
    const where = {
      ...(fagent ? { packagingAgentId: fagent } : {}),
      ...(fstatus ? { status: fstatus } : {}),
      ...(parseDay(ffrom, false) ? { from: parseDay(ffrom, false) } : {}),
      ...(parseDay(fto, true) ? { to: parseDay(fto, true) } : {}),
      ...(q ? { q } : {}),
    };
    const [items, warehouses, agents, assignments, total, received] = await Promise.all([
      prisma.stockItem.findMany(ITEM_ORDER),
      prisma.warehouse.findMany(WH_SELECT),
      listPackagingAgents(),
      listAssignments(PAGE_SIZE, skipFor(apage), where),
      countAssignments(where),
      // Recent inflows the assign form can book against (id + human label).
      listMovements({ kind: "biri_received", take: 20 }),
    ]);
    const biriItems = items.filter((i) => (BIRI_KINDS as readonly string[]).includes(i.kind));
    const formItems = biriItems.length > 0 ? biriItems : items;
    const receivedOpts = received.map((m) => ({
      movementId: m.id,
      label: `${m.displayDate.toISOString().slice(0, 10)} · ${m.stockItem.code} · ${Number(m.quantity)}`,
    }));

    panel = (
      <AssignPanel
        canWrite={canAssign}
        items={formItems}
        warehouses={warehouses}
        agents={agents}
        received={receivedOpts}
        assignments={assignments}
        total={total}
        page={apage}
        params={sp}
        filters={{ fagent, fstatus: fstatusRaw, ffrom, fto, q }}
        clearHref={clearHref}
        returnTo={viewHref("assign", {
          fagent: fagent || undefined,
          fstatus: fstatusRaw || undefined,
          ffrom: ffrom || undefined,
          fto: fto || undefined,
          q: q || undefined,
        })}
      />
    );
  } else {
    // Ledger tab: this menu's kinds, narrowed by the filter bar.
    const page = pageNum(sp);
    const fitem = str(sp.fitem);
    const fwh = str(sp.fwh);
    const fkindRaw = str(sp.fkind);
    const fkind = (KIND_FILTERS as readonly string[]).includes(fkindRaw)
      ? (fkindRaw as (typeof KIND_FILTERS)[number])
      : "";
    const ffrom = str(sp.ffrom);
    const fto = str(sp.fto);
    const q = str(sp.q).trim();
    const where = {
      ...(fkind ? { kind: fkind } : { kinds: [...LEDGER_KINDS] }),
      ...(fitem ? { stockItemId: fitem } : {}),
      ...(fwh ? { warehouseId: fwh } : {}),
      ...(parseDay(ffrom, false) ? { from: parseDay(ffrom, false) } : {}),
      ...(parseDay(fto, true) ? { to: parseDay(fto, true) } : {}),
      ...(q ? { q } : {}),
    };
    const [items, warehouses, movements, total] = await Promise.all([
      prisma.stockItem.findMany(ITEM_ORDER),
      prisma.warehouse.findMany(WH_SELECT),
      listMovements({ ...where, take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements(where),
    ]);
    const biriItems = items.filter((i) => (BIRI_KINDS as readonly string[]).includes(i.kind));
    const formItems = biriItems.length > 0 ? biriItems : items;

    panel = (
      <LedgerPanel
        items={formItems}
        warehouses={warehouses}
        movements={movements}
        total={total}
        page={page}
        params={sp}
        filters={{ fitem, fwh, fkind: fkindRaw, ffrom, fto, q }}
        clearHref={clearHref}
      />
    );
  }

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText = msg === "assigned" ? t("biriAssigned") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("agentBiriTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("agentBiriSubtitle")}</p>
        </div>
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      <BiriTabs
        tab={tab}
        labels={{
          balance: t("tabBalance"),
          assign: t("tabAssign"),
          ledger: t("tabLedger"),
        }}
      />

      {panel}
    </div>
  );
}
