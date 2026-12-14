import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { listBatches, listRecipes } from "@/server/stock/recipes";

import { CreateRecipeDialog } from "./create-recipe-dialog";
import { RunBatchDialog } from "./run-batch-dialog";
import { SetStatusForm } from "./set-status-form";

export const metadata = { robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  ratio: "errRatioSum",
  items: "errNoItems",
  dup: "errDupRecipe",
  item: "errBadItem",
  insufficient: "errBatchInsufficient",
  not_active: "errNotActive",
  output: "errBatchOutput",
};

export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string; bpage?: string }>;
}) {
  await requirePagePermission("recipe.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  // Two lists, two pagers: `page` drives the recipe cards, `bpage` the batch
  // history table underneath. Sharing one key would make them jump together.
  const page = pageNum(sp);
  const bpage = pageNum(sp, "bpage");
  const session = await auth();
  const can = (p: string) => (session?.user?.id ? hasPermission(session.user.id, p) : Promise.resolve(false));
  const [canManage, canBatch, items, recipes, warehouses, batches, recipeCount, batchCount] =
    await Promise.all([
      can("recipe.manage"),
      can("production.batch_write"),
      prisma.stockItem.findMany({
        where: { deletedAt: null, isActive: true },
        orderBy: { code: "asc" },
        select: { id: true, code: true, nameEn: true, kind: true, uom: { select: { code: true } } },
      }),
      listRecipes(PAGE_SIZE, skipFor(page)),
      prisma.warehouse.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, select: { id: true, code: true } }),
      listBatches(PAGE_SIZE, skipFor(bpage)),
      prisma.recipe.count({ where: { deletedAt: null } }),
      prisma.productionBatch.count(),
    ]);

  const balRows = await prisma.stockBalance.findMany({
    select: { stockItemId: true, warehouseId: true, quantity: true },
  });
  const balances: Record<string, number> = {};
  for (const b of balRows) balances[`${b.stockItemId}>${b.warehouseId}`] = Number(b.quantity);

  const errText = err ? t((ERRORS[err] ?? "errBadItem") as "errBadItem") : null;
  const msgText =
    msg === "created"
      ? t("recipeCreated")
      : msg === "status"
        ? t("recipeStatusUpdated")
        : msg?.startsWith("batch:")
          ? `${t("batchCreated")} ${msg.slice(6)}`
          : null;

  const statusBadge = (s: string) =>
    s === "active" ? (
      <Badge>{t("statusActive")}</Badge>
    ) : s === "draft" ? (
      <Badge variant="secondary">{t("statusDraft")}</Badge>
    ) : (
      <Badge variant="outline">{t("statusArchived")}</Badge>
    );

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("recipesTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("recipesSubtitle")}</p>
        </div>
        {canManage ? <CreateRecipeDialog items={items} /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* Recipe list */}
      {recipes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noRecipes")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {recipes.map((r) => (
            <div key={r.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{r.code} v{r.version}</span>
                    {statusBadge(r.status)}
                  </div>
                  <p className="font-medium">{r.nameEn}</p>
                  <p className="text-sm text-muted-foreground">{r.nameBn}</p>
                </div>
                <div className="flex items-center gap-2">
                  {canManage && r.status !== "active" ? (
                    <SetStatusForm id={r.id} status="active" label={t("activate")} />
                  ) : null}
                  {canManage && r.status === "active" ? (
                    <SetStatusForm id={r.id} status="archived" label={t("archive")} />
                  ) : null}
                  {canBatch && r.status === "active" ? (
                    <RunBatchDialog
                      recipeId={r.id}
                      recipeCode={r.code}
                      raws={r.items.map((i) => ({
                        stockItemId: i.stockItemId,
                        code: i.stockItem.code,
                        uomCode: i.stockItem.uom.code,
                        ratio: Number(i.ratio),
                      }))}
                      warehouses={warehouses}
                      balances={balances}
                    />
                  ) : null}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">{t("fieldOutputItem")}:</span>
                <Badge variant="outline">
                  {r.outputStockItem.code} — {r.outputStockItem.nameEn}
                </Badge>
                <span className="ml-2 text-muted-foreground">→</span>
                {r.items.map((i) => (
                  <Badge key={i.stockItemId} variant="secondary">
                    {i.stockItem.code} {Number(i.ratio)}%
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <Pagination page={page} total={recipeCount} pageSize={PAGE_SIZE} params={sp} />

      {/* Batch history */}
      <div>
        <h2 className="text-lg font-semibold">{t("batchesTitle")}</h2>
        {batches.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("noBatches")}</p>
        ) : (
          <>
          <div className="mt-3 hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">{t("colBatchNo")}</th>
                  <th className="px-4 py-3">{t("colRecipe")}</th>
                  <th className="px-4 py-3">{t("colWarehouse")}</th>
                  <th className="px-4 py-3 text-right">{t("colInput")}</th>
                  <th className="px-4 py-3 text-right">{t("colOutput")}</th>
                  <th className="px-4 py-3 text-right">{t("colLoss")}</th>
                  <th className="px-4 py-3 text-right">{t("colYield")}</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => {
                  const input = Number(b.inputQty);
                  const yieldPct = input > 0 ? ((Number(b.outputQty) / input) * 100).toFixed(1) : "0";
                  return (
                    <tr key={b.id} className="border-b border-border/50 last:border-0">
                      <td className="px-4 py-2.5 font-mono text-xs">{b.batchNo}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs text-muted-foreground">{b.recipe.code}</span>{" "}
                        {b.recipe.nameEn}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{b.warehouse.code}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{<Num value={input} />}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{<Num value={Number(b.outputQty)} />}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{<Num value={Number(b.lossQty)} />}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{yieldPct}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 flex flex-col gap-3 md:hidden">
            {batches.map((b) => {
              const input = Number(b.inputQty);
              const yieldPct = input > 0 ? ((Number(b.outputQty) / input) * 100).toFixed(1) : "0";
              return (
                <MobileCard
                  key={b.id}
                  title={<span className="font-mono">{b.batchNo}</span>}
                  meta={
                    <>
                      <span className="font-mono">{b.recipe.code}</span> — {b.recipe.nameEn}
                    </>
                  }
                  fields={[
                    {
                      label: t("colWarehouse"),
                      value: <span className="font-mono">{b.warehouse.code}</span>,
                    },
                    { label: t("colInput"), value: <Num value={input} /> },
                    { label: t("colOutput"), value: <Num value={Number(b.outputQty)} /> },
                    { label: t("colLoss"), value: <Num value={Number(b.lossQty)} /> },
                    { label: t("colYield"), value: `${yieldPct}%` },
                  ]}
                />
              );
            })}
          </ul>
          </>
        )}
      </div>

      <Pagination page={bpage} total={batchCount} pageSize={PAGE_SIZE} params={sp} param="bpage" />
    </div>
  );
}
