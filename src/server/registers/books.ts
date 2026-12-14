import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";

/** Register books: staff-owned, row-scoped (PLAN §5.3). */

export class BookError extends Error {
  constructor(public code: "missing" | "duplicate" | "forbidden") {
    super(code);
    this.name = "BookError";
  }
}

/**
 * Visibility scoping (PLAN §6.3 - repository-level row scoping):
 *  - `register.assign_books` (admin) sees ALL books
 *  - everyone else sees books assigned to them + unassigned books
 *    (a book assigned to another staff member is invisible).
 */
export function bookVisibilityWhere(userId: string, canAssign: boolean) {
  return canAssign ? {} : { OR: [{ staffAccountId: userId }, { staffAccountId: null }] };
}

/** Mutation scoping: only the assigned staff (or an assign_books holder). */
export function canMutateBook(book: { staffAccountId: string | null }, userId: string, canAssign: boolean): boolean {
  return canAssign || book.staffAccountId === userId;
}

export async function listBooks(userId: string, canAssign: boolean, take?: number, skip = 0) {
  return prisma.registerBook.findMany({
    where: { deletedAt: null, ...bookVisibilityWhere(userId, canAssign) },
    orderBy: { code: "asc" },
    // Unbounded by default: the visibility tests want the whole set. Only the
    // registers page pages it.
    skip,
    ...(take === undefined ? {} : { take }),
    include: {
      staffAccount: { select: { id: true, name: true } },
      _count: { select: { weeklyRecords: true } },
    },
  });
}

export async function getBook(id: string, userId: string, canAssign: boolean) {
  const book = await prisma.registerBook.findFirst({
    where: { id, deletedAt: null, ...bookVisibilityWhere(userId, canAssign) },
    include: { staffAccount: { select: { id: true, name: true } } },
  });
  if (!book) throw new BookError("missing");
  return book;
}

export async function createBook(
  input: { code: string; name: string; staffAccountId?: string | null },
  actorId: string,
) {
  const existing = await prisma.registerBook.findUnique({ where: { code: input.code } });
  if (existing) throw new BookError("duplicate");
  const book = await prisma.registerBook.create({
    data: {
      code: input.code,
      name: input.name,
      staffAccountId: input.staffAccountId ?? null,
    },
  });
  await recordAudit({
    accountId: actorId,
    action: "register_book_created",
    entity: "register_book",
    entityId: book.id,
    after: { code: input.code, name: input.name, staffAccountId: input.staffAccountId ?? null },
  });
  return book;
}

export async function assignBook(bookId: string, staffAccountId: string | null, actorId: string) {
  const before = await prisma.registerBook.findUnique({
    where: { id: bookId },
    select: { staffAccountId: true },
  });
  if (!before) throw new BookError("missing");
  const book = await prisma.registerBook.update({
    where: { id: bookId },
    data: { staffAccountId },
  });
  await recordAudit({
    accountId: actorId,
    action: "register_book_assigned",
    entity: "register_book",
    entityId: bookId,
    before: { staffAccountId: before.staffAccountId },
    after: { staffAccountId },
  });
  return book;
}
