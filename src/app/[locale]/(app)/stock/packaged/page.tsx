import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { BalanceCard } from "@/components/stock/balance-card";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countMovements, listBalances, listMovements } from "@/server/stock/movements";

import { parsePackagedTab, type PackagedTab } from "./tab-config";
import { PackagedTabs } from "./tabs";
import { LedgerPanel } from "./ledger-panel";
import { PackagingAgentDialog } from "../../packaging-agents/packaging-agent-dialog";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Packaged Product (stock split 2026-12-17, tabs 2026-12-21): the
 * end of the pipeline, split into URL-synced tabs like Raw Material - the
 * server renders exactly ONE panel and fetches only what it needs:
 *
 *   balance (default)  brand-item balances
 *   ledger             every from_packaging inflow behind the filter bar
 *
 * The old `receipt` tab (a batch-receipt form that posted `from_packaging`)
 * is GONE (client request 2026-12-21): packaged stock is meant to arrive
 * with the packaging flow, so this menu only READS it. Historical receipts
 * stay visible through the Ledger, which reads the movements they posted.
 */
const BRAND_KINDS = ["brand"] as const;
const LEDGER_KINDS = ["from_packaging"] as const;

/** Flash codes the quick-create dialog on this page's header can land with. */
const ERRORS: Record<string, string> = {
  dup: "errDup",
  missing: "errNotFound",
  bad_input: "errBadInput",
};

type Sp = {
  msg?: string;
  err?: string;
  tab?: string;
  page?: string;
  fitem?: string;
  fwh?: string;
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
function viewHref(tab: PackagedTab, filters: Record<string, string | undefined>): string {
  const p = new URLSearchParams({ tab });
  for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
  return `/stock/packaged?${p.toString()}`;
}

const ITEM_ORDER = {
  orderBy: { code: "asc" as const },
  where: { deletedAt: null, isActive: true },
  select: { id: true, code: true, nameEn: true, uomId: true, kind: true },
} as const;
const WH_SELECT = {
  orderBy: { code: "asc" as const },
  where: { isActive: true },
  select: { id: true, code: true },
} as const;

export default async function PackagedProductPage({
  searchParams,
}: {
  searchParams: Promise<Sp>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const tab = parsePackagedTab(str(sp.tab));
  const { msg, err } = sp;

  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canManageAgents = await hasPermission(userId, "agent.manage");

  const clearHref = viewHref(tab, {});

  let panel: ReactNode = null;

  if (tab === "balance") {
    const allRows = await listBalances();
    const rows = allRows.filter((r) => (BRAND_KINDS as readonly string[]).includes(r.kind));
    panel = <BalanceCard title={t("packagedBalances")} rows={rows} empty={t("noBalances")} />;
  } else {
    // Ledger tab: this menu's only kind, narrowed by the filter bar.
    const page = pageNum(sp);
    const fitem = str(sp.fitem);
    const fwh = str(sp.fwh);
    const ffrom = str(sp.ffrom);
    const fto = str(sp.fto);
    const q = str(sp.q).trim();
    const where = {
      kinds: [...LEDGER_KINDS],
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
    const brandItems = items.filter((i) => (BRAND_KINDS as readonly string[]).includes(i.kind));
    const finishedItems = items.filter((i) => i.kind === "finished");
    const formItems =
      brandItems.length > 0 ? brandItems : finishedItems.length > 0 ? finishedItems : items;

    panel = (
      <LedgerPanel
        items={formItems}
        warehouses={warehouses}
        movements={movements}
        total={total}
        page={page}
        params={sp}
        filters={{ fitem, fwh, ffrom, fto, q }}
        clearHref={clearHref}
      />
    );
  }

  const errText = err ? t((ERRORS[err] ?? "errBadInput") as "errBadInput") : null;
  const msgText = msg === "agentCreated" ? t("packagingAgentCreated") : null;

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

      <PackagedTabs
        tab={tab}
        labels={{
          balance: t("tabBalance"),
          ledger: t("tabLedger"),
        }}
      />

      {panel}
    </div>
  );
}
