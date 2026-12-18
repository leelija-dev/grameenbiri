import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countMovements, listBalances, listMovements } from "@/server/stock/movements";
import { countPurchaseReceipts, listPurchaseReceipts } from "@/server/stock/purchases";
import { MovementForm } from "@/components/stock/movement-form";

import { PurchaseForm } from "./purchase-form";
import { recordCorrectionAction } from "./actions";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Raw Material (stock split 2026-12-17): the raw side of the
 * business in ONE place - balances of raw/blend/packaging-material items,
 * purchase receipts (the movement that brings them in), and the correction
 * form for opening/mixing/returns. The ledger below shows exactly the kinds
 * this menu posts; other menus show their own.
 */
const RAW_KINDS = ["raw", "blend", "packaging_material"] as const;

const LEDGER_KINDS = [
  "purchase",
  "mix_in",
  "mix_out",
  "opening",
  "return",
  "adjustment",
] as const;

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  purchase: "kindPurchase",
  mix_in: "kindMixIn",
  mix_out: "kindMixOut",
  return: "kindReturn",
  adjustment: "kindAdjustment",
};

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  inactive: "errInactive",
  bad_kind: "errBadKind",
  date: "errDate",
  image: "errImage",
};

export default async function RawMaterialPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string; rpage?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const rpage = pageNum(sp, "rpage");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canWrite, canPurchase] = await Promise.all([
    hasPermission(userId, "stock.write"),
    hasPermission(userId, "stock.purchase"),
  ]);

  const [
    items,
    warehouses,
    uoms,
    edges,
    movements,
    movementTotal,
    receipts,
    receiptTotal,
  ] = await Promise.all([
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
    prisma.uom.findMany({ orderBy: { code: "asc" }, select: { id: true, code: true } }),
    prisma.uomConversion.findMany({
      select: { stockItemId: true, fromUomId: true, toUomId: true, factor: true },
    }),
    listMovements({ kinds: [...LEDGER_KINDS], take: PAGE_SIZE, skip: skipFor(page) }),
    countMovements({ kinds: [...LEDGER_KINDS] }),
    listPurchaseReceipts(PAGE_SIZE, skipFor(rpage)),
    countPurchaseReceipts(),
  ]);

  // The form only offers raw-side items; the ledger shows every item that
  // moved (a blend consumed by a mix_out belongs here too).
  const rawItems = items.filter((i) => (RAW_KINDS as readonly string[]).includes(i.kind));
  const formItems = rawItems.length > 0 ? rawItems : items;

  const allRows = await listBalances();
  const balanceRows = allRows.filter((r) => (RAW_KINDS as readonly string[]).includes(r.kind));

  const balances: Record<string, number> = {};
  for (const r of balanceRows) balances[`${r.stockItemId}>${r.warehouseId}`] = r.quantity;

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText =
    msg === "created" ? t("movementCreated") : msg === "purchased" ? t("purchaseCreated") : null;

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

      {/* --- balances of raw-side items ---------------------------------- */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("rawBalances")}</h2>
        </div>
        {balanceRows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noBalances")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">{t("colItem")}</th>
                  <th className="px-4 py-3">{t("colWarehouse")}</th>
                  <th className="px-4 py-3">{t("colQuantity")}</th>
                  <th className="px-4 py-3">{t("colKind")}</th>
                </tr>
              </thead>
              <tbody>
                {balanceRows.map((r) => {
                  const low = r.reorderLevel !== null && r.quantity <= r.reorderLevel;
                  return (
                    <tr
                      key={`${r.stockItemId}>${r.warehouseId}`}
                      className="border-b border-border/50 last:border-0"
                    >
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                        <span className="font-medium">{r.itemNameEn}</span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs">{r.warehouseCode}</td>
                      <td className="px-4 py-2.5">
                        <span className={low ? "font-semibold text-destructive" : ""}>
                          <Num value={r.quantity} />
                        </span>{" "}
                        <span className="text-xs text-muted-foreground">{r.uomCode}</span>
                        {low ? (
                          <Badge variant="destructive" className="ml-2">
                            {t("lowStock")}
                          </Badge>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {t(
                          (r.kind === "blend"
                            ? "kindBlend"
                            : r.kind === "packaging_material"
                              ? "kindPackaging"
                              : "kindRaw") as "kindRaw",
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* --- purchase receipt -------------------------------------------- */}
      {canPurchase && formItems.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("purchaseSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("purchaseSectionHint")}</p>
          </div>
          <PurchaseForm items={formItems} warehouses={warehouses} uoms={uoms} />
        </section>
      ) : null}

      {receipts.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card">
          <div className="border-b border-border px-5 py-4">
            <h2 className="font-semibold">{t("receiptListTitle")}</h2>
          </div>
          <ul className="divide-y divide-border/50">
            {receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-xs text-muted-foreground">
                    {r.receiptDate.toISOString().slice(0, 10)}
                  </span>
                  <span className="font-medium">{r.supplier ?? "—"}</span>
                  {r.totalAmount !== null ? (
                    <span className="font-mono text-muted-foreground">
                      ₹<Num value={Number(r.totalAmount)} />
                    </span>
                  ) : null}
                  {r.note ? (
                    <span className="max-w-48 truncate text-xs text-muted-foreground">{r.note}</span>
                  ) : null}
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{r.enteredBy?.name ?? "—"}</span>
                  {r.imageMime ? (
                    <a
                      href={`/stock/raw/receipt/${r.id}/image`}
                      className="rounded-md border border-border px-2 py-1 font-medium hover:border-primary/50"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {t("viewImage")}
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          <div className="px-5 pb-4">
            <Pagination page={rpage} total={receiptTotal} pageSize={PAGE_SIZE} params={sp} param="rpage" />
          </div>
        </section>
      ) : null}

      {/* --- corrections (opening / mix / return / adjustment) ------------ */}
      {canWrite && formItems.length > 0 && warehouses.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{t("correctionSection")}</h2>
            <p className="text-sm text-muted-foreground">{t("correctionSectionHint")}</p>
          </div>
          <MovementForm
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
            kinds={["opening", "mix_in", "mix_out", "return", "adjustment"]}
            action={recordCorrectionAction}
          />
        </section>
      ) : null}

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
                    <Badge variant="secondary">
                      {t((KIND_LABEL[m.kind] ?? "kindOpening") as "kindOpening")}
                    </Badge>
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
      </section>
    </div>
  );
}
