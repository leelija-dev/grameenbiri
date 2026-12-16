import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { listMovements } from "@/server/stock/movements";

import { MovementForm } from "./movement-form";

export const metadata = { robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  item_inactive: "errInactive",
  warehouse_missing: "errInactive",
};

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  purchase: "kindPurchase",
  mix_in: "kindMixIn",
  mix_out: "kindMixOut",
  to_agent: "kindToAgent",
  from_agent: "kindFromAgent",
  to_packaging: "kindToPackaging",
  from_packaging: "kindFromPackaging",
  return: "kindReturn",
  adjustment: "kindAdjustment",
};

export default async function MovementsPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const canWrite = session?.user?.id ? await hasPermission(session.user.id, "stock.write") : false;

  const [items, warehouses, uoms, edges, movements, movementTotal] = await Promise.all([
    prisma.stockItem.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameEn: true, uomId: true },
    }),
    prisma.warehouse.findMany({
      where: { isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true },
    }),
    prisma.uom.findMany({ orderBy: { code: "asc" }, select: { id: true, code: true } }),
    prisma.uomConversion.findMany({
      select: { stockItemId: true, fromUomId: true, toUomId: true, factor: true },
    }),
    listMovements({ take: PAGE_SIZE, skip: skipFor(page) }),
    prisma.stockMovement.count(),
  ]);

  const balances: Record<string, number> = {};
  const balRows = await prisma.stockBalance.findMany({
    select: { stockItemId: true, warehouseId: true, quantity: true },
  });
  for (const b of balRows) balances[`${b.stockItemId}>${b.warehouseId}`] = Number(b.quantity);

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText = msg === "created" ? t("movementCreated") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("movementsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("movementsSubtitle")}</p>
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {canWrite && items.length > 0 && warehouses.length > 0 ? (
        <MovementForm
          items={items}
          warehouses={warehouses}
          uoms={uoms}
          edges={edges.map((e) => ({
            stockItemId: e.stockItemId,
            fromUomId: e.fromUomId,
            toUomId: e.toUomId,
            factor: Number(e.factor),
          }))}
          balances={balances}
        />
      ) : null}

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
                  <Badge variant="secondary">{t((KIND_LABEL[m.kind] ?? "kindOpening") as "kindOpening")}</Badge>
                </td>
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs text-muted-foreground">{m.stockItem.code}</span>{" "}
                  {m.stockItem.nameEn}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs">{m.warehouse.code}</td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {<Num value={Number(m.quantity)} />}{" "}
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
              badge={
                <Badge variant="secondary">
                  {t((KIND_LABEL[m.kind] ?? "kindOpening") as "kindOpening")}
                </Badge>
              }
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
                { label: t("colBy"), value: m.enteredBy?.name ?? "—" },
                { label: t("colNote"), value: m.note ?? "—", full: true },
              ]}
            />
          ))}
        </ul>
      )}

      <Pagination page={page} total={movementTotal} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
