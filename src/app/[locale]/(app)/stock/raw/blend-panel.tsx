import { Fragment } from "react";
import { getTranslations } from "next-intl/server";

import { Badge, Button, Pagination } from "@/components";
import { Num } from "@/components/num";
import { KIND_LABEL } from "@/components/stock/movement-ledger";
import { PAGE_SIZE } from "@/lib/paginate";
import type { listMovements } from "@/server/stock/movements";
import type { listBatches, listRecipes } from "@/server/stock/recipes";

import { MixDialog } from "./mix-dialog";
import { revertBatchAction } from "./actions";

type Recipe = Awaited<ReturnType<typeof listRecipes>>[number];
type Batch = Awaited<ReturnType<typeof listBatches>>[number];
type MovementRow = Awaited<ReturnType<typeof listMovements>>[number];
type WhOpt = { id: string; code: string };

const TABLE_COLS = 11;

/**
 * Blend tab: run a recipe batch ("New mix" dialog with the
 * required-vs-available preview - run-batch moved here from the Recipes
 * menu, 2026-12-18), the batch table/cards with each batch's movement
 * history in a <details> row, and one-click Revert. The tab no longer
 * carries a shared ledger section - a batch's own movements live with it.
 */
export async function BlendPanel({
  recipes,
  warehouses,
  balances,
  batches,
  batchTotal,
  bpage,
  sp,
  revertedIds,
  movementsByBatch,
  canBatch,
}: {
  recipes: Recipe[];
  warehouses: WhOpt[];
  balances: Record<string, number>;
  batches: Batch[];
  batchTotal: number;
  bpage: number;
  sp: Record<string, string | string[] | undefined>;
  revertedIds: Set<string>;
  /** refId (batch id) -> its movements, oldest first (batch + its revert). */
  movementsByBatch: Map<string, MovementRow[]>;
  canBatch: boolean;
}) {
  const t = await getTranslations("Stock");
  // Active unless archived: a draft row is still runnable, only a retired
  // (archived) recipe drops out of the batch dialog.
  const activeRecipes = recipes.filter((r) => r.status !== "archived");
  const recipeOpts = activeRecipes.map((r) => ({
    id: r.id,
    code: r.code,
    raws: r.items.map((i) => ({
      stockItemId: i.stockItemId,
      code: i.stockItem.code,
      uomCode: i.stockItem.uom.code,
      ratio: Number(i.ratio),
    })),
  }));

  const yieldPct = (b: Batch): string => {
    const input = Number(b.inputQty);
    return input > 0 ? ((Number(b.outputQty) / input) * 100).toFixed(1) : "0";
  };
  const kindLabel = (kind: string) => t((KIND_LABEL[kind] ?? "kindOpening") as "kindOpening");

  /** The movements of ONE batch: kind, item, qty, by, note, when. */
  const historyOf = (batchId: string) => {
    const rows = movementsByBatch.get(batchId) ?? [];
    if (rows.length === 0) {
      return <p className="text-muted-foreground">{t("noMovements")}</p>;
    }
    return (
      <ul className="flex flex-col gap-1.5 pt-2">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{kindLabel(m.kind)}</Badge>
            <span className="font-mono text-muted-foreground">{m.stockItem.code}</span>
            <span className="font-mono">
              <Num value={Number(m.quantity)} />{" "}
              <span className="text-muted-foreground">{m.stockItem.uom.code}</span>
            </span>
            <span className="text-muted-foreground">{m.enteredBy?.name ?? "—"}</span>
            {m.note ? <span className="max-w-48 truncate text-muted-foreground">{m.note}</span> : null}
            <span className="text-muted-foreground">{m.occurredAt.toLocaleDateString()}</span>
          </li>
        ))}
      </ul>
    );
  };

  const rawChips = (b: Batch) => (
    <>
      {b.items.map((i, idx) => (
        <span key={i.stockItemId} className="font-mono text-xs text-muted-foreground">
          {idx > 0 ? " · " : null}
          {i.stockItem.code} <Num value={Number(i.quantity)} /> {i.stockItem.uom.code}
        </span>
      ))}
    </>
  );

  const revertForm = (b: Batch, reverted: boolean) =>
    canBatch && !reverted ? (
      <form action={revertBatchAction}>
        <input type="hidden" name="batchId" value={b.id} />
        <Button type="submit" variant="destructive" size="sm">
          {t("revertBtn")}
        </Button>
      </form>
    ) : null;

  const statusOf = (reverted: boolean) =>
    reverted ? (
      <Badge variant="secondary">{t("reverted")}</Badge>
    ) : (
      <span className="text-muted-foreground">—</span>
    );

  return (
    <>
      {canBatch && recipeOpts.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("mixSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("mixSectionHint")}</p>
          </div>
          <MixDialog recipes={recipeOpts} warehouses={warehouses} balances={balances} />
        </section>
      ) : !canBatch ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
          {t("noBatchPermission")}
        </p>
      ) : null}

      {/* --- batches: table (md+) + cards, each with its own history ------- */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("batchesTitle")}</h2>
        </div>
        {batches.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noBatches")}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">{t("colBatchNo")}</th>
                    <th className="px-4 py-3">{t("colRecipe")}</th>
                    <th className="px-4 py-3">{t("colWarehouse")}</th>
                    <th className="px-4 py-3">{t("colWhen")}</th>
                    <th className="px-4 py-3">{t("colRaws")}</th>
                    <th className="px-4 py-3 text-right">{t("colInput")}</th>
                    <th className="px-4 py-3 text-right">{t("colOutput")}</th>
                    <th className="px-4 py-3 text-right">{t("colLoss")}</th>
                    <th className="px-4 py-3 text-right">{t("colYield")}</th>
                    <th className="px-4 py-3">{t("colStatus")}</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const reverted = revertedIds.has(b.id);
                    return (
                      <Fragment key={b.id}>
                        <tr className="border-b border-border/40">
                          <td className="px-4 py-2.5 font-mono text-xs">{b.batchNo}</td>
                          <td className="px-4 py-2.5">
                            <span className="font-mono text-xs text-muted-foreground">{b.recipe.code}</span>{" "}
                            {b.recipe.nameEn}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs">{b.warehouse.code}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                            {b.producedAt.toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2.5 text-xs">{rawChips(b)}</td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <Num value={Number(b.inputQty)} />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <Num value={Number(b.outputQty)} />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <Num value={Number(b.lossQty)} />
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">{yieldPct(b)}%</td>
                          <td className="px-4 py-2.5">{statusOf(reverted)}</td>
                          <td className="px-4 py-2.5 text-right">{revertForm(b, reverted)}</td>
                        </tr>
                        <tr className="border-b border-border/50 last:border-0">
                          <td colSpan={TABLE_COLS} className="px-4 pb-3">
                            <details className="text-xs">
                              <summary className="cursor-pointer select-none text-muted-foreground">
                                {t("ledgerTitle")}
                              </summary>
                              {historyOf(b.id)}
                            </details>
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="flex flex-col gap-3 p-4 md:hidden">
              {batches.map((b) => {
                const reverted = revertedIds.has(b.id);
                return (
                  <li key={b.id} className="rounded-xl border border-border bg-background p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-muted-foreground">{b.batchNo}</span>
                        <span className="font-medium">{b.recipe.nameEn}</span>
                        {revertForm(b, reverted)}
                      </div>
                      {statusOf(reverted)}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <span className="font-mono">{b.recipe.code}</span> ·{" "}
                      <span className="font-mono">{b.warehouse.code}</span> ·{" "}
                      {b.producedAt.toLocaleDateString()}
                    </p>
                    <div className="mt-2 grid grid-cols-4 gap-2 text-xs">
                      <div>
                        <span className="text-muted-foreground">{t("colInput")}</span>
                        <br />
                        <span className="font-mono">
                          <Num value={Number(b.inputQty)} />
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">{t("colOutput")}</span>
                        <br />
                        <span className="font-mono">
                          <Num value={Number(b.outputQty)} />
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">{t("colLoss")}</span>
                        <br />
                        <span className="font-mono">
                          <Num value={Number(b.lossQty)} />
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">{t("colYield")}</span>
                        <br />
                        <span className="font-mono">{yieldPct(b)}%</span>
                      </div>
                    </div>
                    <p className="mt-2 text-xs">{rawChips(b)}</p>
                    {b.note ? (
                      <p className="mt-1 text-xs text-muted-foreground">{b.note}</p>
                    ) : null}
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer select-none text-muted-foreground">
                        {t("ledgerTitle")}
                      </summary>
                      {historyOf(b.id)}
                    </details>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div className="px-5 pb-4">
          <Pagination page={bpage} total={batchTotal} pageSize={PAGE_SIZE} params={sp} param="bpage" />
        </div>
      </section>
    </>
  );
}
