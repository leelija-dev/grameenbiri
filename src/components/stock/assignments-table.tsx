import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";
import { PAGE_SIZE } from "@/lib/paginate";

import type { listAssignments } from "@/server/stock/assignments";

type AssignmentRow = Awaited<ReturnType<typeof listAssignments>>[number];

/**
 * The assignment list - ONE rendering shared by Stock → Agent Biri's Assign
 * tab and the Packaging agent statement (`/packaging-agents/[id]`), so the
 * two can never drift apart. A table from `md` up and a MobileCard per row
 * below it, then the pager.
 *
 * The statement already knows which agent it is showing, so `showAgent`
 * drops the (redundant) packaging-agent column there.
 */
export async function AssignmentsTable({
  rows,
  total,
  page,
  params,
  param = "apage",
  showAgent = true,
  empty,
}: {
  rows: AssignmentRow[];
  total: number;
  page: number;
  params: Record<string, string | string[] | undefined>;
  /** Query key carrying this list's page number. */
  param?: string;
  showAgent?: boolean;
  /** Empty-state sentence (the two hosts word it differently). */
  empty: string;
}) {
  const t = await getTranslations("Stock");

  if (rows.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        {empty}
      </p>
    );
  }

  const statusBadge = (status: string) => (
    <Badge variant={status === "completed" ? "outline" : "secondary"}>
      {status === "completed" ? t("statusCompleted") : t("statusOpen")}
    </Badge>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3">{t("colWhen")}</th>
              {showAgent ? <th className="px-4 py-3">{t("fieldPackagingAgent")}</th> : null}
              <th className="px-4 py-3">{t("colItem")}</th>
              <th className="px-4 py-3 text-right">{t("colQty")}</th>
              <th className="px-4 py-3">{t("colStatus")}</th>
              <th className="px-4 py-3">{t("colBy")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id} className="border-b border-border/50 last:border-0">
                <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                  {a.assignedAt.toISOString().slice(0, 10)}
                </td>
                {showAgent ? (
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-xs text-muted-foreground">
                      {a.packagingAgent.code}
                    </span>{" "}
                    {a.packagingAgent.name}
                  </td>
                ) : null}
                <td className="px-4 py-2.5">
                  <span className="font-mono text-xs text-muted-foreground">
                    {a.stockItem.code}
                  </span>{" "}
                  {a.stockItem.nameEn}
                  <span className="ml-2 text-xs text-muted-foreground">{a.warehouse.code}</span>
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  <Num value={Number(a.quantity)} />{" "}
                  <span className="text-xs text-muted-foreground">{a.stockItem.uom.code}</span>
                </td>
                <td className="px-4 py-2.5">{statusBadge(a.status)}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{a.enteredBy?.name ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {rows.map((a) => (
          <MobileCard
            key={a.id}
            // The list names WHO holds it; the statement (which already knows
            // the agent) names WHAT is held.
            title={showAgent ? a.packagingAgent.name : a.stockItem.nameEn}
            meta={
              <span className="font-mono">
                {showAgent ? a.packagingAgent.code : a.stockItem.code}
              </span>
            }
            badge={statusBadge(a.status)}
            fields={[
              ...(showAgent
                ? [
                    {
                      label: t("colItem"),
                      value: (
                        <span className="text-xs font-normal">
                          {a.stockItem.code} · {a.stockItem.nameEn}
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                label: t("colWarehouse"),
                value: <span className="text-xs font-normal">{a.warehouse.code}</span>,
              },
              {
                label: t("colQty"),
                value: (
                  <>
                    <Num value={Number(a.quantity)} />{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      {a.stockItem.uom.code}
                    </span>
                  </>
                ),
              },
              {
                label: t("colWhen"),
                value: (
                  <span className="text-xs font-normal text-muted-foreground">
                    {a.assignedAt.toISOString().slice(0, 10)}
                  </span>
                ),
              },
              {
                label: t("colBy"),
                value: <span className="text-xs font-normal">{a.enteredBy?.name ?? "—"}</span>,
              },
            ]}
          />
        ))}
      </ul>

      <Pagination page={page} total={total} pageSize={PAGE_SIZE} params={params} param={param} />
    </div>
  );
}
