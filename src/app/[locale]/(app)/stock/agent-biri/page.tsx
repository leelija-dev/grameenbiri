import { Badge, MobileCard, Pagination } from "@/components";
import { Num } from "@/components/num";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { countMovements, listBalances, listMovements } from "@/server/stock/movements";
import {
  countAssignments,
  listAssignments,
  listPackagingAgents,
} from "@/server/stock/assignments";

import { AssignBiriForm } from "./assign-form";
import { PackagingAgentDialog } from "./packaging-agent-dialog";
import { ReceiveBiriForm } from "./receive-form";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Stock → Agent Biri (stock split 2026-12-17): the middle stage of the
 * pipeline. Receive finished biri back from a field agent (IN), then hand
 * it to a packaging agent (OUT) - each step posts its own movement and the
 * assignment list shows who currently holds what.
 */
const BIRI_KINDS = ["finished"] as const;
const LEDGER_KINDS = ["biri_received", "to_packaging"] as const;

const KIND_LABEL: Record<string, string> = {
  biri_received: "kindBiriReceived",
  to_packaging: "kindToPackaging",
};

const ERRORS: Record<string, string> = {
  insufficient: "errInsufficient",
  empty: "errEmpty",
  no_path: "errNoPath",
  bad_qty: "errBadQty",
  inactive: "errInactive",
  date: "errDate",
  not_found: "errNotFound",
  not_open: "errNotOpen",
  dup: "errDup",
  bad_input: "errBadInput",
};

export default async function AgentBiriPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string; apage?: string }>;
}) {
  await requirePagePermission("stock.read");

  const t = await getTranslations("Stock");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const apage = pageNum(sp, "apage");
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const [canAssign, canManageAgents] = await Promise.all([
    hasPermission(userId, "stock.assign"),
    hasPermission(userId, "agent.manage"),
  ]);

  const [items, warehouses, agents, movements, movementTotal, assignments, assignmentTotal] =
    await Promise.all([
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
      listPackagingAgents(),
      listMovements({ kinds: [...LEDGER_KINDS], take: PAGE_SIZE, skip: skipFor(page) }),
      countMovements({ kinds: [...LEDGER_KINDS] }),
      listAssignments(PAGE_SIZE, skipFor(apage)),
      countAssignments(),
    ]);

  // The forms offer the biri items this menu handles; a fresh install with
  // no `finished` item yet still gets a usable form (fall back to all items).
  const biriItems = items.filter((i) => (BIRI_KINDS as readonly string[]).includes(i.kind));
  const formItems = biriItems.length > 0 ? biriItems : items;

  // Recent inflows the assign form can book against (id + human label).
  const received = await listMovements({ kind: "biri_received", take: 20 });
  const receivedOpts = received.map((m) => ({
    movementId: m.id,
    label: `${m.occurredAt.toISOString().slice(0, 10)} · ${m.stockItem.code} · ${Number(m.quantity)}`,
  }));

  // Balances of the biri items, for the menu's own stock view.
  const allRows = await listBalances();
  const balanceRows = allRows.filter((r) => (BIRI_KINDS as readonly string[]).includes(r.kind));

  const errText = err ? t((ERRORS[err] ?? "errEmpty") as "errEmpty") : null;
  const msgText =
    msg === "received"
      ? t("biriReceived")
      : msg === "assigned"
        ? t("biriAssigned")
        : msg === "agentCreated"
          ? t("packagingAgentCreated")
          : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("agentBiriTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("agentBiriSubtitle")}</p>
        </div>
        {canManageAgents ? <PackagingAgentDialog returnTo="/stock/agent-biri" /> : null}
      </div>

      {msgText ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{msgText}</div>
      ) : null}
      {errText ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errText}
        </div>
      ) : null}

      {/* --- balances of biri items --------------------------------------- */}
      <section className="rounded-2xl border border-border bg-card">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">{t("agentBiriBalances")}</h2>
        </div>
        {balanceRows.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noBalances")}</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {balanceRows.map((r) => (
              <li
                key={`${r.stockItemId}>${r.warehouseId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
              >
                <span>
                  <span className="font-mono text-xs text-muted-foreground">{r.itemCode}</span>{" "}
                  <span className="font-medium">{r.itemNameEn}</span>{" "}
                  <span className="text-xs text-muted-foreground">· {r.warehouseCode}</span>
                </span>
                <span className="font-mono">
                  <Num value={r.quantity} />{" "}
                  <span className="text-xs text-muted-foreground">{r.uomCode}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* --- receive + assign --------------------------------------------- */}
      {canAssign && formItems.length > 0 && warehouses.length > 0 ? (
        <>
          <section className="flex flex-col gap-4">
            <div>
              <h2 className="text-lg font-semibold">{t("receiveSection")}</h2>
              <p className="text-sm text-muted-foreground">{t("receiveSectionHint")}</p>
            </div>
            <ReceiveBiriForm items={formItems} warehouses={warehouses} />
          </section>

          {agents.length > 0 ? (
            <section className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold">{t("assignSection")}</h2>
                <p className="text-sm text-muted-foreground">{t("assignSectionHint")}</p>
              </div>
              <AssignBiriForm
                items={formItems}
                warehouses={warehouses}
                agents={agents}
                received={receivedOpts}
              />
            </section>
          ) : (
            <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
              {t("noPackagingAgents")}
            </p>
          )}
        </>
      ) : null}

      {/* --- assignments: who holds what ---------------------------------- */}
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{t("assignmentListTitle")}</h2>
        {assignments.length === 0 ? (
          <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
            {t("noAssignments")}
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">{t("colWhen")}</th>
                    <th className="px-4 py-3">{t("fieldPackagingAgent")}</th>
                    <th className="px-4 py-3">{t("colItem")}</th>
                    <th className="px-4 py-3 text-right">{t("colQty")}</th>
                    <th className="px-4 py-3">{t("colStatus")}</th>
                    <th className="px-4 py-3">{t("colBy")}</th>
                  </tr>
                </thead>
                <tbody>
                  {assignments.map((a) => (
                    <tr key={a.id} className="border-b border-border/50 last:border-0">
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                        {a.assignedAt.toISOString().slice(0, 10)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs text-muted-foreground">
                          {a.packagingAgent.code}
                        </span>{" "}
                        {a.packagingAgent.name}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs text-muted-foreground">
                          {a.stockItem.code}
                        </span>{" "}
                        {a.stockItem.nameEn}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {a.warehouse.code}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <Num value={Number(a.quantity)} />{" "}
                        <span className="text-xs text-muted-foreground">{a.stockItem.uom.code}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge variant={a.status === "completed" ? "outline" : "secondary"}>
                          {a.status === "completed" ? t("statusCompleted") : t("statusOpen")}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        {a.enteredBy?.name ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="flex flex-col gap-3 md:hidden">
              {assignments.map((a) => (
                <MobileCard
                  key={a.id}
                  title={a.packagingAgent.name}
                  meta={<span className="font-mono">{a.packagingAgent.code}</span>}
                  badge={
                    <Badge variant={a.status === "completed" ? "outline" : "secondary"}>
                      {a.status === "completed" ? t("statusCompleted") : t("statusOpen")}
                    </Badge>
                  }
                  fields={[
                    {
                      label: t("colItem"),
                      value: (
                        <span className="text-xs font-normal">
                          {a.stockItem.code} · {a.stockItem.nameEn}
                        </span>
                      ),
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
                  ]}
                />
              ))}
            </ul>
            <Pagination page={apage} total={assignmentTotal} pageSize={PAGE_SIZE} params={sp} param="apage" />
          </>
        )}
      </section>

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
                    <Badge variant={m.kind === "to_packaging" ? "destructive" : "secondary"}>
                      {t((KIND_LABEL[m.kind] ?? "kindBiriReceived") as "kindBiriReceived")}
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
                  <Badge variant={m.kind === "to_packaging" ? "destructive" : "secondary"}>
                    {t((KIND_LABEL[m.kind] ?? "kindBiriReceived") as "kindBiriReceived")}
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
