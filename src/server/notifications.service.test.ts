import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { markAllRead, notificationSummary } from "@/server/notifications";

import { FIX, seedFixtures } from "../../test/service-fixtures";

/**
 * Notification service tests (header bell).
 *
 * The whole contract is SCOPING: the bell shows one account's rows and
 * "mark all read" must never stamp another user's notifications read.
 */

const PREFIX = "svc-notif-";

beforeAll(seedFixtures);

beforeEach(async () => {
  await prisma.notification.deleteMany({ where: { id: { startsWith: PREFIX } } });
});

afterAll(async () => {
  await prisma.notification.deleteMany({ where: { id: { startsWith: PREFIX } } });
});

let seq = 0;
// Fixed past window so ordering is deterministic: a higher sequence number
// is always the NEWER row (and nothing is ever stamped in the future).
const at = (offsetMs: number) => new Date(Date.now() - 120_000 + offsetMs);

async function make(
  overrides: Partial<{ accountId: string; titleBn: string; titleEn: string; readAt: Date | null }> = {},
  accountId: string = FIX.userId,
) {
  seq += 1;
  return prisma.notification.create({
    data: {
      id: `${PREFIX}${seq}`,
      accountId,
      titleBn: "বাংলা শিরোনাম",
      titleEn: "English title",
      bodyBn: "বাংলা বডি",
      bodyEn: "English body",
      createdAt: at(seq * 1000),
      ...overrides,
    },
  });
}

describe("notificationSummary", () => {
  it("returns only the signed-in user's rows, newest first", async () => {
    await make({ titleEn: "Older" }, FIX.userId);
    await make({ titleEn: "Newer" }, FIX.userId);
    // Somebody else's: must never surface for FIX.userId.
    await make({ titleEn: "Other user" }, FIX.ownerId);

    const summary = await notificationSummary(FIX.userId, "en");
    expect(summary.items.map((n) => n.title)).toEqual(["Newer", "Older"]);
    expect(summary.unreadCount).toBe(2);
  });

  it("picks the title/body column for the requested locale", async () => {
    await make({}, FIX.userId);

    const bn = await notificationSummary(FIX.userId, "bn");
    const en = await notificationSummary(FIX.userId, "en");
    expect(bn.items[0].title).toBe("বাংলা শিরোনাম");
    expect(bn.items[0].body).toBe("বাংলা বডি");
    expect(en.items[0].title).toBe("English title");
    expect(en.items[0].body).toBe("English body");
  });

  it("flags read rows and counts only the unread ones", async () => {
    await make({ readAt: new Date() }, FIX.userId);
    await make({}, FIX.userId);

    const summary = await notificationSummary(FIX.userId, "en");
    expect(summary.unreadCount).toBe(1);
    expect(summary.items.filter((n) => n.read)).toHaveLength(1);
  });

  it("caps the list at `take` without changing the unread count", async () => {
    await make({}, FIX.userId);
    await make({}, FIX.userId);
    await make({}, FIX.userId);

    const summary = await notificationSummary(FIX.userId, "en", 2);
    expect(summary.items).toHaveLength(2);
    expect(summary.unreadCount).toBe(3);
  });
});

describe("markAllRead", () => {
  it("stamps only that user's unread rows and reports how many", async () => {
    await make({}, FIX.userId);
    await make({}, FIX.userId);
    const readAlready = await make({ readAt: new Date() }, FIX.userId);
    const other = await make({}, FIX.ownerId);

    expect(await markAllRead(FIX.userId)).toBe(2);

    const mine = await notificationSummary(FIX.userId, "en");
    expect(mine.unreadCount).toBe(0);
    expect(mine.items.find((n) => n.id === readAlready.id)?.read).toBe(true);

    // The other account is untouched - the forged-call blast radius.
    const theirs = await notificationSummary(FIX.ownerId, "en");
    expect(theirs.unreadCount).toBe(1);
    expect(theirs.items.find((n) => n.id === other.id)?.read).toBe(false);
  });

  it("is a no-op when there is nothing unread", async () => {
    await make({ readAt: new Date() }, FIX.userId);
    expect(await markAllRead(FIX.userId)).toBe(0);
  });
});
