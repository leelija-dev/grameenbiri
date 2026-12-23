import { Badge, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { listRecipes } from "@/server/stock/recipes";

import { CreateRecipeDialog } from "./create-recipe-dialog";
import { SetStatusForm } from "./set-status-form";

export const metadata = { robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  ratio: "errRatioSum",
  items: "errNoItems",
  dup: "errDupRecipe",
  item: "errBadItem",
};

export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("recipe.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  // Recipe templates only since 2026-12-18: run-batch and the batch history
  // live on Stock → Raw Material → Blend, which owns the movements it posts.
  const page = pageNum(sp);
  const session = await auth();
  const can = (p: string) => (session?.user?.id ? hasPermission(session.user.id, p) : Promise.resolve(false));
  const [canManage, canActivate, items, recipes, recipeCount] = await Promise.all([
    can("recipe.manage"),
    // Activating/archiving is a separate, narrower right: the staff who run
    // batches flip a draft live without gaining recipe creation.
    can("recipe.activate"),
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameEn: true, kind: true, uom: { select: { code: true } } },
    }),
    listRecipes(PAGE_SIZE, skipFor(page)),
    prisma.recipe.count({ where: { deletedAt: null } }),
  ]);

  const errText = err ? t((ERRORS[err] ?? "errBadItem") as "errBadItem") : null;
  const msgText =
    msg === "created"
      ? t("recipeCreated")
      : msg === "status"
        ? t("recipeStatusUpdated")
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
                  {canActivate && r.status !== "active" ? (
                    <SetStatusForm id={r.id} status="active" label={t("activate")} />
                  ) : null}
                  {canActivate && r.status === "active" ? (
                    <SetStatusForm id={r.id} status="archived" label={t("archive")} />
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
    </div>
  );
}
