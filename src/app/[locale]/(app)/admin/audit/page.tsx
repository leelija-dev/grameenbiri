import { Badge, MobileCard, Pagination, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { requirePagePermission } from "@/lib/permissions";
import { getTranslations } from "next-intl/server";

import { prisma } from "@/lib/db";

export const metadata = { robots: { index: false, follow: false } };

/**
 * Audit log viewer (PLAN M10): read-only, admin-gated by the layout
 * (audit.read is an admin permission). Server-side pages of 25 - the log is
 * append-only and grows forever, so the list is paginated rather than capped.
 */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; entity?: string; page?: string }>;
}) {
  await requirePagePermission("audit.read");

  const t = await getTranslations("Admin");
  const sp = await searchParams;
  const { action, entity } = sp;
  const page = pageNum(sp);

  const [entries, actions, entities, entryCount] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        ...(action ? { action } : {}),
        ...(entity ? { entity } : {}),
      },
      orderBy: { createdAt: "desc" },
      skip: skipFor(page),
      take: PAGE_SIZE,
      include: { account: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
    }),
    prisma.auditLog.findMany({
      distinct: ["entity"],
      select: { entity: true },
      orderBy: { entity: "asc" },
    }),
    prisma.auditLog.count({
      where: {
        ...(action ? { action } : {}),
        ...(entity ? { entity } : {}),
      },
    }),
  ]);

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("auditTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("auditSubtitle")}</p>
      </div>

      {/* Filters (GET - shareable/bookmarkable) */}
      <form method="GET" className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="f-action" className="text-xs font-medium text-muted-foreground">
            {t("filterAction")}
          </label>
          <select
            id="f-action"
            name="action"
            defaultValue={action ?? ""}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("filterAll")}</option>
            {actions.map((a) => (
              <option key={a.action} value={a.action}>
                {a.action}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="f-entity" className="text-xs font-medium text-muted-foreground">
            {t("filterEntity")}
          </label>
          <select
            id="f-entity"
            name="entity"
            defaultValue={entity ?? ""}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("filterAll")}</option>
            {entities.map((e) => (
              <option key={e.entity} value={e.entity}>
                {e.entity}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t("apply")}
        </button>
      </form>

      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("colTime")}</TableHead>
              <TableHead>{t("colUser")}</TableHead>
              <TableHead>{t("filterAction")}</TableHead>
              <TableHead>{t("filterEntity")}</TableHead>
              <TableHead>{t("colIp")}</TableHead>
              <TableHead>{t("colDetail")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                  {e.createdAt.toLocaleString()}
                </TableCell>
                <TableCell className="text-sm">{e.account?.name ?? "—"}</TableCell>
                <TableCell>
                  <Badge variant={e.action.includes("failed") || e.action.includes("locked") ? "destructive" : "secondary"}>
                    {e.action}
                  </Badge>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{e.entity}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{e.ip ?? "—"}</TableCell>
                <TableCell className="max-w-md truncate font-mono text-xs text-muted-foreground">
                  {e.after ? JSON.stringify(e.after) : e.before ? JSON.stringify(e.before) : "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {entries.length > 0 ? (
        <ul className="flex flex-col gap-3 md:hidden">
          {entries.map((e) => (
            <MobileCard
              key={e.id}
              title={e.account?.name ?? "—"}
              meta={e.createdAt.toLocaleString()}
              badge={
                <Badge
                  variant={
                    e.action.includes("failed") || e.action.includes("locked")
                      ? "destructive"
                      : "secondary"
                  }
                >
                  {e.action}
                </Badge>
              }
              fields={[
                { label: t("filterEntity"), value: e.entity },
                {
                  label: t("colIp"),
                  value: <span className="font-mono">{e.ip ?? "—"}</span>,
                },
                {
                  label: t("colDetail"),
                  value: (
                    <span className="break-all font-mono text-xs font-normal text-muted-foreground">
                      {e.after ? JSON.stringify(e.after) : e.before ? JSON.stringify(e.before) : "—"}
                    </span>
                  ),
                  full: true,
                },
              ]}
            />
          ))}
        </ul>
      ) : null}

      {entries.length === 0 ? <p className="text-sm text-muted-foreground">{t("noAudit")}</p> : null}

      <Pagination page={page} total={entryCount} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
