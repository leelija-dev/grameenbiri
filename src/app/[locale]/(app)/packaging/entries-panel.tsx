import { getTranslations } from "next-intl/server";
import { MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";

import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { Link } from "@/i18n/navigation";
import { prisma } from "@/lib/db";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countPackagingEntries, getConversionConfig, listPackagingEntries } from "@/server/packaging";

import { EntryForm } from "./entry-form";

/**
 * The packaging register's own body (client request 2026-12-21, moved onto
 * the agent statement 2026-12-22): ONE inline form on top (create, or a
 * correction when `?edit=` is present and the user may correct), a filter
 * bar over the history, then the paginated table / mobile cards below.
 *
 * It used to BE a page at `/packaging`, then the module landing page's
 * `?tab=entries` panel; entries are AGENT-WISE now, so it renders on
 * `/packaging-agents/[id]?tab=entries` - in place of the old Receipts tab -
 * and every URL it builds (returnTo / clear / edit / pager) carries the
 * agent id and `tab=entries`. Only THAT agent's rows are listed, the
 * one-per-day rule and the running balance are theirs alone, and `?edit=`
 * is scoped to them too (a foreign id simply never matches).
 *
 * Money + counts: the biri OUT is an assignment in Stock → Agent Biri, while
 * the packaged IN is posted by the entry itself (one `from_packaging` line
 * per counted brand) - so this panel hands the form the warehouses, the
 * conversion mapping and the dates already taken. There is no "what moved"
 * column here either: the Packaged Product ledger carries those rows.
 */
type Sp = Record<string, string | string[] | undefined>;

/** Single value out of a search param (Next may hand back an array). */
function str(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

/** Edit-dialog payload, built once so the table row and the mobile card
    can never drift apart. */
function entryPayload(e: {
  id: string;
  entryDate: Date;
  bindu: unknown;
  gram: unknown;
  filter: unknown;
  other: unknown;
  bag: unknown;
  work: unknown;
  payDate: Date | null;
  payAmount: unknown;
  remarks: string | null;
}) {
  return {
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
  };
}

/** `YYYY-MM-DD` → Date; absent or garbage → undefined (the filter drops). */
function day(v: string): Date | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function EntriesPanel({
  agentId,
  sp,
  canEntry,
  canCorrect,
  canConfigure,
}: {
  /** The agent whose statement hosts this panel - scopes every query and URL. */
  agentId: string;
  sp: Sp;
  canEntry: boolean;
  canCorrect: boolean;
  canConfigure: boolean;
}) {
  const t = await getTranslations("Packaging");
  const page = pageNum(sp);
  const ffrom = str(sp.ffrom);
  const fto = str(sp.fto);
  const q = str(sp.q).trim();

  const filters = {
    packagingAgentId: agentId,
    ...(day(ffrom) ? { from: day(ffrom) } : {}),
    ...(day(fto) ? { to: day(fto) } : {}),
    ...(q ? { q } : {}),
  };
  const [entries, total] = await Promise.all([
    listPackagingEntries(PAGE_SIZE, skipFor(page), filters),
    countPackagingEntries(filters),
  ]);

  // ?edit=<id> prefills the inline form for a correction (data.correct only).
  // Scoped to THIS agent: a stale/foreign id simply renders no edit mode.
  const editId = str(sp.edit).trim();
  const editRow =
    editId && canCorrect
      ? await prisma.packagingEntry.findFirst({ where: { id: editId, packagingAgentId: agentId } })
      : null;

  // Where saves land: the current view WITHOUT `edit` (Save drops out of
  // edit mode; Cancel comes back to the same filtered page). `tab` is set
  // first so it always survives in the query string.
  const base = new URLSearchParams({ tab: "entries" });
  if (ffrom) base.set("ffrom", ffrom);
  if (fto) base.set("fto", fto);
  if (q) base.set("q", q);
  if (page > 1) base.set("page", String(page));
  const qs = base.toString();
  const returnTo = `/packaging-agents/${agentId}?${qs}`;
  const editHref = (id: string) => `/packaging-agents/${agentId}?${qs}&edit=${id}`;
  const clearHref = `/packaging-agents/${agentId}?tab=entries`;

  // What the entry form needs to reject a bad submit BEFORE it round-trips
  // (a rejected server action comes back with the form emptied): the
  // warehouses counts can land in, the conversion mapping, and the days this
  // agent already has a row for. Fetched only when the form renders.
  const formOpen = canEntry || Boolean(editRow && canCorrect);
  const noConversion = {
    brandItems: { bindu: null, gram: null, filter: null, other: null },
    outputItemId: null,
  };
  const [warehouses, conversion, takenRows] = await Promise.all([
    formOpen
      ? prisma.warehouse.findMany({
          where: { isActive: true, deletedAt: null },
          orderBy: { code: "asc" },
          select: { id: true, code: true },
        })
      : Promise.resolve([]),
    formOpen ? getConversionConfig() : Promise.resolve(null),
    formOpen
      ? prisma.packagingEntry.findMany({
          where: { packagingAgentId: agentId },
          select: { entryDate: true },
        })
      : Promise.resolve([]),
  ]);
  const takenDates = takenRows.map((r) => r.entryDate.toISOString().slice(0, 10));

  const fields: FilterField[] = [
    { type: "date", name: "ffrom", label: t("filterFrom"), value: ffrom },
    { type: "date", name: "fto", label: t("filterTo"), value: fto },
    {
      type: "text",
      name: "q",
      label: t("filterSearch"),
      value: q,
      placeholder: t("searchPlaceholder"),
    },
  ];

  return (
    <>
      {canConfigure ? (
        <div className="flex justify-end">
          <Link
            href="/admin/conversion"
            className="inline-flex h-10 items-center rounded-md border border-border px-4 text-sm font-medium hover:border-primary/50"
          >
            {t("conversionLink")}
          </Link>
        </div>
      ) : null}

      {/* The one entry form: create, or the correction `?edit=` points at. */}
      {formOpen ? (
        <EntryForm
          edit={editRow ? entryPayload(editRow) : null}
          agentId={agentId}
          returnTo={returnTo}
          cancelHref={returnTo}
          warehouses={warehouses}
          takenDates={takenDates}
          conversion={
            conversion
              ? { brandItems: conversion.items, outputItemId: conversion.outputItemId }
              : noConversion
          }
        />
      ) : null}

      <FilterBar
        tab="entries"
        fields={fields}
        clearHref={clearHref}
        labels={{ all: t("filterAll"), apply: t("filterApply"), clear: t("filterClear") }}
      />

      {entries.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("noEntries")}
        </p>
      ) : (
        <>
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
                        <Link
                          href={editHref(e.id)}
                          className="inline-flex h-8 items-center rounded-md border border-border px-2.5 text-xs hover:border-primary/50"
                        >
                          {t("edit")}
                        </Link>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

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
                actions={
                  canCorrect ? (
                    <Link
                      href={editHref(e.id)}
                      className="inline-flex h-8 items-center rounded-md border border-border px-2.5 text-xs hover:border-primary/50"
                    >
                      {t("edit")}
                    </Link>
                  ) : undefined
                }
              />
            ))}
          </ul>

          <p className="text-xs text-muted-foreground">
            {t("enteredBy")}: {entries[0].enteredBy?.name ?? "—"}
            {canCorrect ? ` · ${t("editAdminOnly")}` : ""}
          </p>

          <Pagination page={page} total={total} pageSize={PAGE_SIZE} params={sp} />
        </>
      )}
    </>
  );
}
