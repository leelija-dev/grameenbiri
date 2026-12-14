import { Badge, Pagination } from "@/components";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";

import { auth } from "@/lib/auth";
import { PAGE_SIZE, pageNum, skipFor } from "@/lib/paginate";
import { hasPermission, requirePagePermission } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { bookVisibilityWhere, listBooks } from "@/server/registers/books";

import { AssignBookForm } from "./assign-book-form";
import { CreateAgentDialog } from "./create-agent-dialog";
import { CreateBookDialog } from "./create-book-dialog";

export const metadata = { robots: { index: false, follow: false } };

type BookRow = Awaited<ReturnType<typeof listBooks>>[number];

const MSG: Record<string, string> = {
  book_created: "bookCreated",
  book_assigned: "bookAssigned",
  agent_created: "agentCreated",
};
const ERR: Record<string, string> = {
  book_code: "errBookCode",
  book_dup: "errBookDup",
  record_exists: "errRecordExists",
  forbidden: "errRecordForbidden",
  bad_qty: "errQty",
  agent_dup: "errAgentDup",
};

export default async function RegistersPage({
  searchParams,
}: {
  searchParams: Promise<{ msg?: string; err?: string; page?: string }>;
}) {
  await requirePagePermission("register.read");

  const t = await getTranslations("Registers");
  const sp = await searchParams;
  const { msg, err } = sp;
  const page = pageNum(sp);
  const session = await auth();
  const userId = session?.user?.id ?? "";

  const [canAssign, canCreateAgent] = await Promise.all([
    hasPermission(userId, "register.assign_books"),
    hasPermission(userId, "agent.manage"),
  ]);
  const [users, rawItems] = await Promise.all([
    canAssign
      ? prisma.user.findMany({
          where: { isActive: true, deletedAt: null },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    canCreateAgent
      ? prisma.stockItem.findMany({
          where: { deletedAt: null, isActive: true, kind: "raw" },
          select: { id: true, code: true, nameEn: true },
        })
      : Promise.resolve([]),
  ]);
  const [books, bookCount] = await Promise.all([
    listBooks(userId, canAssign, PAGE_SIZE, skipFor(page)),
    // Same visibility scope as listBooks, or the pager would count books the
    // caller cannot see.
    prisma.registerBook.count({
      where: { deletedAt: null, ...bookVisibilityWhere(userId, canAssign) },
    }),
  ]);
  const agents = canCreateAgent
    ? await prisma.agent.findMany({
        where: { deletedAt: null },
        select: { id: true, code: true, name: true },
      })
    : [];

  const msgKey = msg && msg in MSG ? (MSG[msg] as "bookCreated") : null;
  const errKey = err && err in ERR ? (ERR[err] as "errBookCode") : null;

  return (
    <div className="flex flex-1 flex-col gap-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("registersTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("registersSubtitle")}</p>
        </div>
        <div className="flex gap-2">
          {canCreateAgent ? <CreateAgentDialog items={rawItems} /> : null}
          {canAssign ? <CreateBookDialog users={users} /> : null}
        </div>
      </div>

      {msgKey ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm">{t(msgKey)}</div>
      ) : null}
      {errKey ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {t(errKey)}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {books.map((book) => (
          <BookCard
            key={book.id}
            book={book}
            canAssign={canAssign}
            users={users}
            labels={{
              open: t("openRecord"),
              assign: t("fieldAssignTo"),
              unassigned: t("unassigned"),
              count: t("entriesCount"),
            }}
          />
        ))}
      </div>
      {books.length === 0 ? <p className="text-sm text-muted-foreground">{t("noRecords")}</p> : null}

      <Pagination page={page} total={bookCount} pageSize={PAGE_SIZE} params={sp} />

      {agents.length > 0 ? (
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-semibold">{t("agentSection")}</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {agents.map((a) => (
              <Badge key={a.id} variant="outline">
                {a.code} — {a.name}
              </Badge>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function BookCard({
  book,
  canAssign,
  users,
  labels,
}: {
  book: BookRow;
  canAssign: boolean;
  users: { id: string; name: string }[];
  labels: { open: string; assign: string; unassigned: string; count: string };
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-muted-foreground">{book.code}</span>
        <Badge variant="secondary">{labels.count.replace("{count}", String(book._count.weeklyRecords))}</Badge>
      </div>
      <p className="mt-2 font-medium">{book.name}</p>
      <p className="text-sm text-muted-foreground">
        {book.staffAccount ? book.staffAccount.name : labels.unassigned}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          href={`/registers/${book.id}`}
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          {labels.open}
        </Link>
        {canAssign ? <AssignBookForm bookId={book.id} users={users} label={labels.assign} /> : null}
      </div>
    </div>
  );
}
