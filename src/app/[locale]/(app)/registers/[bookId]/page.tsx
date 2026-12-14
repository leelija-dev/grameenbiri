import { Badge, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { getBook } from "@/server/registers/books";
import { listRecordsForWeek, listWeeks } from "@/server/registers/records";

import { NewRecordForm } from "./new-record-form";

export const metadata = { robots: { index: false, follow: false } };

const ERR: Record<string, string> = {
  record_exists: "errRecordExists",
  forbidden: "errRecordForbidden",
  not_found: "errNotFound",
};

export default async function BookPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookId: string }>;
  searchParams: Promise<{ week?: string; msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("register.read");

  const t = await getTranslations("Registers");
  const { bookId } = await params;
  const sp = await searchParams;
  const { week, msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";
  const canAssign = await hasPermission(userId, "register.assign_books");
  const canEntry = await hasPermission(userId, "register.entry");

  const book = await getBook(bookId, userId, canAssign);
  const weeks = await listWeeks(bookId, { userId, canAssign });
  const activeWeek = week && weeks.some((w) => w.weekStart === week) ? week : weeks[weeks.length - 1]?.weekStart;
  const records = activeWeek ? await listRecordsForWeek(bookId, activeWeek, { userId, canAssign }) : [];
  // `creatableAgents` needs the WHOLE week (an agent with a record on page 2
  // must not be offered a second one), so the list is fetched in full and
  // only the rendering is paged - listRecordsForWeek sorts by recordCode, so
  // a plain slice keeps a stable order.
  const pageRows = records.slice(skipFor(page), skipFor(page) + PAGE_SIZE);
  const agents = await prisma.agent.findMany({
    where: { deletedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true },
  });
  const activeAgents = new Set(records.map((r) => r.agentId));
  const creatableAgents = agents.filter((a) => !activeAgents.has(a.id));

  const errKey = err && err in ERR ? (ERR[err] as "errRecordExists") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div>
        <div className="flex items-center gap-2">
          <Link href="/registers" className="text-sm text-muted-foreground hover:underline">
            ← {t("registersTitle")}
          </Link>
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          {book.name} <span className="font-mono text-base text-muted-foreground">({book.code})</span>
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("bookSection")}: {book.staffAccount?.name ?? t("unassigned")}
        </p>
      </div>

      {/* Week strip */}
      <div className="flex flex-wrap gap-2">
        {weeks.map((w) => {
          const isActive = w.weekStart === activeWeek;
          return (
            <Link
              key={w.weekStart}
              href={`/registers/${bookId}?week=${w.weekStart}`}
              className={`rounded-lg border px-3 py-2 text-sm transition-colors ${
                isActive
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card hover:border-primary/50"
              }`}
            >
              <div className="font-medium">{w.weekStart.slice(5)}</div>
              <div className={`text-xs ${isActive ? "opacity-80" : "text-muted-foreground"}`}>
                {w.recordCode ? `Sl. ${w.recordCode}` : "—"}
                {w.status === "closed" ? " ✓" : w.status === "open" ? " •" : ""}
              </div>
            </Link>
          );
        })}
      </div>

      {msg === "record_created" ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{t("recordCreated")}</div>
      ) : null}
      {errKey ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t(errKey)}
        </div>
      ) : null}

      {/* Records for the active week */}
      <div className="rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="font-semibold">
            {t("recordsFor")} {activeWeek}
          </h2>
          {canEntry && creatableAgents.length > 0 ? (
            <NewRecordForm bookId={bookId} weekStart={activeWeek ?? ""} agents={creatableAgents} />
          ) : null}
        </div>
        {records.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted-foreground">{t("noRecords")}</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {pageRows.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="flex items-center gap-3">
                  <Badge variant={r.status === "closed" ? "outline" : "secondary"}>
                    Sl. {r.recordCode}
                  </Badge>
                  <span className="font-medium">{r.agent.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {t("entriesCount").replace("{count}", String(r._count.dailyEntries))}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={r.isFinal ? "default" : "secondary"}>
                    {r.status === "closed" ? t("statusClosedW") : r.isFinal ? t("final") : t("draft")}
                  </Badge>
                  <Link
                    href={`/registers/${bookId}/${r.id}`}
                    className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    {t("openRecord")}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Pagination page={page} total={records.length} pageSize={PAGE_SIZE} params={sp} />
    </div>
  );
}
