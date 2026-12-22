import { getTranslations } from "next-intl/server";

import { FilterBar, type FilterField } from "@/components/stock/filter-bar";
import { AssignmentsTable } from "@/components/stock/assignments-table";
import type { listAssignments } from "@/server/stock/assignments";

import { AssignBiriForm } from "./assign-form";

type AssignmentRow = Awaited<ReturnType<typeof listAssignments>>[number];
type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };
type AgentOpt = { id: string; code: string; name: string };
type ReceivedOpt = { movementId: string; label: string };

/**
 * Assign tab: the single-entry form on top, then "who currently holds what"
 * below with its own filters (agent, status, range, search) and pager
 * (`apage`). Same shape as every other panel on these reworked menus.
 *
 * The list itself renders through the shared AssignmentsTable - the same
 * component the Packaging agent statement uses, minus its agent column.
 */
export async function AssignPanel({
  canWrite,
  items,
  warehouses,
  agents,
  received,
  assignments,
  total,
  page,
  params,
  filters,
  clearHref,
  returnTo,
}: {
  canWrite: boolean;
  items: ItemOpt[];
  warehouses: WhOpt[];
  agents: AgentOpt[];
  received: ReceivedOpt[];
  assignments: AssignmentRow[];
  total: number;
  page: number;
  params: Record<string, string | string[] | undefined>;
  filters: { fagent: string; fstatus: string; ffrom: string; fto: string; q: string };
  clearHref: string;
  returnTo: string;
}) {
  const t = await getTranslations("Stock");

  const fields: FilterField[] = [
    {
      type: "select",
      name: "fagent",
      label: t("fieldPackagingAgent"),
      value: filters.fagent,
      options: agents.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
    },
    {
      type: "select",
      name: "fstatus",
      label: t("colStatus"),
      value: filters.fstatus,
      options: [
        { value: "open", label: t("statusOpen") },
        { value: "completed", label: t("statusCompleted") },
      ],
    },
    { type: "date", name: "ffrom", label: t("filterFrom"), value: filters.ffrom },
    { type: "date", name: "fto", label: t("filterTo"), value: filters.fto },
    {
      type: "text",
      name: "q",
      label: t("filterSearch"),
      value: filters.q,
      placeholder: t("searchPlaceholder"),
    },
  ];

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">{t("assignSection")}</h2>
        <p className="text-sm text-muted-foreground">{t("assignSectionHint")}</p>
      </div>

      {canWrite ? (
        agents.length > 0 ? (
          <AssignBiriForm
            items={items}
            warehouses={warehouses}
            agents={agents}
            received={received}
            returnTo={returnTo}
          />
        ) : (
          <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
            {t("noPackagingAgents")}
          </p>
        )
      ) : null}

      <FilterBar
        tab="assign"
        fields={fields}
        clearHref={clearHref}
        labels={{ all: t("filterAll"), apply: t("filterApply"), clear: t("filterClear") }}
      />

      <h3 className="text-sm font-medium text-muted-foreground">{t("assignmentListTitle")}</h3>
      <AssignmentsTable
        rows={assignments}
        total={total}
        page={page}
        params={params}
        param="apage"
        empty={t("noAssignments")}
      />
    </section>
  );
}
