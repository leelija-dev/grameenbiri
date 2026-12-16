import { getTranslations } from "next-intl/server";
import { MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";

import { Link } from "@/i18n/navigation";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { getConversionConfig, listPackagingEntries } from "@/server/packaging";

import { PackagingDialog } from "./packaging-form";

export const metadata = { robots: { index: false, follow: false } };

type Move = { kind: string; quantity: number; code: string };

/**
 * Collapse an entry's movements into "-90 E2E-TOBACCO" / "+180 E2E-BLEND"
 * lines: one OUT line for the whole draw, one IN line per brand (which often
 * share an item, so they are summed rather than repeated).
 */
function stockLines(moves: Move[]): { sign: "-" | "+"; code: string; qty: number }[] {
  const grouped = new Map<string, { sign: "-" | "+"; code: string; qty: number }>();
  for (const m of moves) {
    const sign = m.kind === "to_packaging" ? "-" : "+";
    const key = `${sign}${m.code}`;
    const current = grouped.get(key);
    if (current) current.qty += m.quantity;
    else grouped.set(key, { sign, code: m.code, qty: m.quantity });
  }
  return [...grouped.values()];
}

export default async function PackagingPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("packaging.read");

  const t = await getTranslations("Packaging");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canEntry, canCorrect, canConfigure] = await Promise.all([
    hasPermission(userId, "packaging.entry"),
    hasPermission(userId, "data.correct"),
    hasPermission(userId, "settings.manage"),
  ]);

  const [entries, entryCount, conversion, warehouses, stockItems, balances] = await Promise.all([
    listPackagingEntries(PAGE_SIZE, skipFor(page)),
    prisma.packagingEntry.count(),
    // Everything below only feeds the create dialog - viewers never pay for it.
    canEntry ? getConversionConfig() : null,
    canEntry
      ? prisma.warehouse.findMany({
          where: { isActive: true, deletedAt: null },
          orderBy: { code: "asc" },
          select: { id: true, code: true },
        })
      : [],
    canEntry
      ? prisma.stockItem.findMany({
          where: { deletedAt: null, isActive: true },
          orderBy: { code: "asc" },
          select: { id: true, code: true, nameEn: true, uom: { select: { code: true } } },
        })
      : [],
    canEntry
      ? prisma.stockBalance.findMany({
          select: { stockItemId: true, warehouseId: true, quantity: true },
        })
      : [],
  ]);

  const itemOpts = stockItems.map((i) => ({
    id: i.id,
    code: i.code,
    nameEn: i.nameEn,
    uomCode: i.uom.code,
  }));
  const balanceMap: Record<string, number> = {};
  for (const b of balances) {
    balanceMap[`${b.stockItemId}>${b.warehouseId}`] = Number(b.quantity);
  }

  /** Edit-dialog payload, built once so the table row and the mobile card
      can never drift apart. */
  const dialogEntry = (e: (typeof entries)[number]) => ({
    id: e.id,
    entryDate: e.entryDate.toISOString().slice(0, 10),
    bindu: String(Number(e.bindu)),
    gram: String(Number(e.gram)),
    filter: String(Number(e.filter)),
    other: String(Number(e.other)),
    bag: String(Number(e.bag)),
    work: String(Number(e.work)),
    payDate: e.payDate ? e.payDate.toISOString().slice(0, 10) : null,
    payAmount: String(Number(e.payAmount)),
    remarks: e.remarks,
  });

  const msgText =
    msg === "created" ? t("entryCreated") : msg === "corrected" ? t("entryCorrected") : null;

  // What these entries moved. The ledger IS the record: movements carry
  // refType/refId, so one query for the whole page answers it (no N+1).
  const entryIds = entries.map((e) => e.id);
  const movementRows = entryIds.length
    ? await prisma.stockMovement.findMany({
        where: { refType: "packaging_entry", refId: { in: entryIds } },
        select: {
          refId: true,
          kind: true,
          quantity: true,
          stockItem: { select: { code: true } },
        },
      })
    : [];
  const movesByEntry = new Map<string, Move[]>();
  for (const m of movementRows) {
    if (!m.refId) continue;
    const list = movesByEntry.get(m.refId) ?? [];
    list.push({ kind: m.kind, quantity: Number(m.quantity), code: m.stockItem.code });
    movesByEntry.set(m.refId, list);
  }

  const renderStock = (entryId: string) => {
    const lines = stockLines(movesByEntry.get(entryId) ?? []);
    if (lines.length === 0) return <span className="text-muted-foreground">—</span>;
    return (
      <ul className="flex flex-col gap-0.5 font-mono">
        {lines.map((line) => (
          <li
            key={`${line.sign}${line.code}`}
            className={line.sign === "-" ? "text-destructive" : undefined}
          >
            {line.sign}
            <Num value={line.qty} /> {line.code}
          </li>
        ))}
      </ul>
    );
  };

  // Every code createPackagingAction can emit has a message here; an unknown
  // code shows nothing rather than an unrelated sentence.
  const ERRORS: Record<string, string> = {
    date: "errDate",
    qty: "errQty",
    source: "errSource",
    output: "errOutput",
    conversion: "errConversion",
    insufficient: "errInsufficient",
    stock: "errStock",
  };
  const errText = err && err in ERRORS ? t(ERRORS[err] as "errQty") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("packagingTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("packagingSubtitle")}</p>
        </div>
        <div className="flex gap-2">
          {canConfigure ? (
            <Link
              href="/admin/conversion"
              className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:border-primary/50"
            >
              {t("conversionLink")}
            </Link>
          ) : null}
          {canEntry ? (
            <PackagingDialog
              config={conversion ?? undefined}
              warehouses={warehouses}
              items={itemOpts}
              balances={balanceMap}
            />
          ) : null}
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

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[1000px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-3">{t("colEntryDate")}</th>
              <th className="px-3 py-3 text-right">{t("colBindu")}</th>
              <th className="px-3 py-3 text-right">{t("colGram")}</th>
              <th className="px-3 py-3 text-right">{t("colFilter")}</th>
              <th className="px-3 py-3 text-right">{t("colOther")}</th>
              <th className="px-3 py-3 text-right">{t("colTotalPic")}</th>
              <th className="px-3 py-3">{t("colStockMove")}</th>
              <th className="px-3 py-3 text-right">{t("colBag")}</th>
              <th className="px-3 py-3 text-right">{t("colWork")}</th>
              <th className="px-3 py-3">{t("colPayDate")}</th>
              <th className="px-3 py-3 text-right">{t("colPay")}</th>
              <th className="px-3 py-3 text-right">{t("colBalance")}</th>
              <th className="px-3 py-3">{t("colRemarks")}</th>
              {canCorrect ? <th className="px-3 py-3" /> : null}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-3 py-2.5">{e.entryDate.toISOString().slice(0, 10)}</td>
                <td className="px-3 py-2.5 text-right font-mono">{<Num value={Number(e.bindu)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono">{<Num value={Number(e.gram)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono">{<Num value={Number(e.filter)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono">{<Num value={Number(e.other)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono font-semibold">
                  {<Num value={Number(e.totalPic)} />}
                </td>
                <td className="px-3 py-2.5 text-xs">{renderStock(e.id)}</td>
                <td className="px-3 py-2.5 text-right font-mono">{<Num value={Number(e.bag)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono">₹{<Num value={Number(e.work)} />}</td>
                <td className="px-3 py-2.5 text-xs text-muted-foreground">
                  {e.payDate ? e.payDate.toISOString().slice(0, 10) : "—"}
                </td>
                <td className="px-3 py-2.5 text-right font-mono">₹{<Num value={Number(e.payAmount)} />}</td>
                <td className="px-3 py-2.5 text-right font-mono">₹{<Num value={Number(e.balance)} />}</td>
                <td className="max-w-40 truncate px-3 py-2.5 text-xs text-muted-foreground">
                  {e.remarks ?? "—"}
                </td>
                {canCorrect ? (
                  <td className="px-3 py-2.5 text-right">
                    <PackagingDialog entry={dialogEntry(e)} />
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {entries.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("noEntries")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3 md:hidden">
          {entries.map((e) => (
            <MobileCard
              key={e.id}
              title={e.entryDate.toISOString().slice(0, 10)}
              fields={[
                { label: t("colBindu"), value: <Num value={Number(e.bindu)} /> },
                { label: t("colGram"), value: <Num value={Number(e.gram)} /> },
                { label: t("colFilter"), value: <Num value={Number(e.filter)} /> },
                { label: t("colOther"), value: <Num value={Number(e.other)} /> },
                { label: t("colTotalPic"), value: <Num value={Number(e.totalPic)} /> },
                { label: t("colStockMove"), value: renderStock(e.id), full: true },
                { label: t("colBag"), value: <Num value={Number(e.bag)} /> },
                { label: t("colWork"), value: <>₹<Num value={Number(e.work)} /></> },
                {
                  label: t("colPayDate"),
                  value: e.payDate ? e.payDate.toISOString().slice(0, 10) : "—",
                },
                { label: t("colPay"), value: <>₹<Num value={Number(e.payAmount)} /></> },
                { label: t("colBalance"), value: <>₹<Num value={Number(e.balance)} /></> },
                { label: t("colRemarks"), value: e.remarks ?? "—", full: true },
              ]}
              actions={canCorrect ? <PackagingDialog entry={dialogEntry(e)} /> : undefined}
            />
          ))}
        </ul>
      )}

      {entries.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("enteredBy")}: {entries[0].enteredBy?.name ?? "—"}
          {canCorrect ? ` · ${t("editAdminOnly")}` : ""}
        </p>
      ) : null}

      <Pagination page={page} total={entryCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
