import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  BookError,
  assignBook,
  bookVisibilityWhere,
  canMutateBook,
  createBook,
  getBook,
  listBooks,
} from "@/server/registers/books";

import { FIX, seedFixtures } from "../../../test/service-fixtures";

/**
 * Service tests for register books (PLAN §5.3 / §6.3 row scoping).
 *
 * The guarantee: a book assigned to one staff member is invisible to every
 * other non-admin - both in the list and on a direct getBook() hit.
 */

const PREFIX = "SVC-NEW-";
const admin = { canAssign: true, userId: FIX.userId };
const stranger = { userId: "someone-else", canAssign: false };

beforeAll(seedFixtures);

beforeEach(async () => {
  // Books created here must not accumulate: they are referenced by nothing.
  await prisma.registerBook.deleteMany({ where: { code: { startsWith: PREFIX } } });
});

async function newBook(code: string, staffAccountId?: string | null) {
  return createBook({ code, name: "Temporary Book", staffAccountId }, FIX.userId);
}

describe("createBook", () => {
  it("rejects a duplicate code", async () => {
    await newBook(`${PREFIX}dup`);
    await expect(newBook(`${PREFIX}dup`)).rejects.toBeInstanceOf(BookError);
    await expect(newBook(`${PREFIX}dup`)).rejects.toMatchObject({ code: "duplicate" });
  });

  it("creates an unassigned book by default and audits it", async () => {
    const book = await newBook(`${PREFIX}a`);
    expect(book.staffAccountId).toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: "register_book_created", entityId: book.id },
    });
    expect(audit?.after).toMatchObject({ code: `${PREFIX}a` });
  });

  it("can be created already assigned", async () => {
    const book = await newBook(`${PREFIX}b`, FIX.ownerId);
    expect(book.staffAccountId).toBe(FIX.ownerId);
  });
});

describe("assignBook", () => {
  it("rejects an unknown book", async () => {
    await expect(assignBook("nope", null, FIX.userId)).rejects.toMatchObject({ code: "missing" });
  });

  it("assigns, unassigns and audits before/after", async () => {
    const book = await newBook(`${PREFIX}c`);

    const assigned = await assignBook(book.id, FIX.ownerId, FIX.userId);
    expect(assigned.staffAccountId).toBe(FIX.ownerId);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "register_book_assigned", entityId: book.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.before).toMatchObject({ staffAccountId: null });
    expect(audit?.after).toMatchObject({ staffAccountId: FIX.ownerId });

    const cleared = await assignBook(book.id, null, FIX.userId);
    expect(cleared.staffAccountId).toBeNull();
  });
});

describe("visibility (row scoping, PLAN §6.3)", () => {
  it("admin sees every book regardless of owner", async () => {
    const owned = await newBook(`${PREFIX}d`, FIX.ownerId);
    const mine = await listBooks(FIX.userId, admin.canAssign);

    expect(mine.map((b) => b.id)).toContain(owned.id);
    expect(mine.map((b) => b.id)).toContain(FIX.bookId); // unassigned fixture
  });

  it("a stranger sees unassigned books but not somebody else's", async () => {
    const owned = await newBook(`${PREFIX}e`, FIX.ownerId);
    const unassigned = await newBook(`${PREFIX}f`);

    const visible = await listBooks(stranger.userId, stranger.canAssign);
    const ids = visible.map((b) => b.id);

    expect(ids).toContain(unassigned.id);
    expect(ids).toContain(FIX.bookId); // unassigned is visible to everyone
    expect(ids).not.toContain(owned.id);
  });

  it("the owner sees their own book", async () => {
    const owned = await newBook(`${PREFIX}g`, FIX.ownerId);
    const visible = await listBooks(FIX.ownerId, false);
    expect(visible.map((b) => b.id)).toContain(owned.id);
  });

  it("getBook hides a book the caller cannot see", async () => {
    const owned = await newBook(`${PREFIX}h`, FIX.ownerId);

    await expect(getBook(owned.id, stranger.userId, false)).rejects.toMatchObject({
      code: "missing",
    });
    await expect(getBook(owned.id, FIX.ownerId, false)).resolves.toBeDefined();
    await expect(getBook(owned.id, FIX.userId, true)).resolves.toBeDefined();
  });

  it("canMutateBook allows the admin or the assigned staff, nobody else", () => {
    const unassigned = { staffAccountId: null };
    const owned = { staffAccountId: FIX.ownerId };

    expect(canMutateBook(unassigned, FIX.userId, true)).toBe(true); // admin
    expect(canMutateBook(unassigned, FIX.userId, false)).toBe(false); // unassigned != theirs
    expect(canMutateBook(owned, FIX.ownerId, false)).toBe(true); // assigned to them
    expect(canMutateBook(owned, stranger.userId, false)).toBe(false);
  });

  it("bookVisibilityWhere scopes the query for non-admins", () => {
    expect(bookVisibilityWhere(FIX.userId, true)).toEqual({});
    expect(bookVisibilityWhere(FIX.userId, false)).toEqual({
      OR: [{ staffAccountId: FIX.userId }, { staffAccountId: null }],
    });
  });

  it("hides soft-deleted books from getBook", async () => {
    const book = await newBook(`${PREFIX}i`);
    await prisma.registerBook.update({
      where: { id: book.id },
      data: { deletedAt: new Date() },
    });
    await expect(getBook(book.id, FIX.userId, true)).rejects.toMatchObject({ code: "missing" });
  });
});
