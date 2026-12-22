import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actionContext, actAs, lastRedirect, resetActionContext } from "@test/action-context";
import { FIX, seedFixtures } from "@test/service-fixtures";

import { markNotificationsReadAction, signOutAction } from "./actions";

/**
 * Sign-out action (PLAN M1): with the JWT strategy Auth.js only clears the
 * cookie, so the UserSession registry row MUST be revoked here - otherwise a
 * copied cookie stays valid until expiry, which is the exact hole the registry
 * exists to close.
 */

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.userSession.deleteMany({ where: { userId: FIX.userId } });
});

afterAll(async () => {
  await prisma.userSession.deleteMany({ where: { userId: FIX.userId } });
});

async function makeSession(): Promise<string> {
  const row = await prisma.userSession.create({
    data: {
      userId: FIX.userId,
      expiresAt: new Date(Date.now() + 3_600_000),
      ip: "127.0.0.1",
      lastSeenAt: new Date(),
    },
  });
  return row.id;
}

describe("signOutAction", () => {
  it("revokes the signed-in session's registry row", async () => {
    const sessionId = await makeSession();
    actionContext.session = { user: { id: FIX.userId, sessionId } };

    await signOutAction().catch(() => undefined);

    expect(lastRedirect()).toBe("/login");
    const row = await prisma.userSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(row.revokedAt).not.toBeNull();
    expect(row.revokedBy).toBe("user-signout");
  });

  it("leaves the user's OTHER sessions alone", async () => {
    const mine = await makeSession();
    const other = await makeSession();
    actionContext.session = { user: { id: FIX.userId, sessionId: mine } };

    await signOutAction().catch(() => undefined);

    const otherRow = await prisma.userSession.findUniqueOrThrow({ where: { id: other } });
    expect(otherRow.revokedAt).toBeNull(); // sign-out is per session, not logout-all

    const mineRow = await prisma.userSession.findUniqueOrThrow({ where: { id: mine } });
    expect(mineRow.revokedAt).not.toBeNull();
  });

  it("is a no-op on the registry when there is no session", async () => {
    const existing = await makeSession();
    actAs(null);

    await signOutAction().catch(() => undefined);

    expect(lastRedirect()).toBe("/login");
    const row = await prisma.userSession.findUniqueOrThrow({ where: { id: existing } });
    expect(row.revokedAt).toBeNull(); // nothing to revoke
  });

  it("never blocks sign-out on a stale session id", async () => {
    actionContext.session = { user: { id: FIX.userId, sessionId: "already-gone" } };

    // updateMany matches nothing and the .catch() means the sign-out must
    // still complete and redirect - a DB hiccup cannot strand the user.
    await signOutAction().catch(() => undefined);
    expect(lastRedirect()).toBe("/login");
  });

  it("does not revoke anything when the session row is already gone", async () => {
    const gone = await makeSession();
    await prisma.userSession.delete({ where: { id: gone } });
    actionContext.session = { user: { id: FIX.userId, sessionId: gone } };

    await signOutAction().catch(() => undefined);
    expect(lastRedirect()).toBe("/login");
    expect(await prisma.userSession.findUnique({ where: { id: gone } })).toBeNull();
  });
});

/**
 * Header bell "mark all read". The action can only ever stamp its CALLER's
 * rows (markAllRead is accountId-scoped), and being signed out is a silent
 * no-op - the shell renders the button for a live session only.
 */
const NOTIF_PREFIX = "svc-act-notif-";

async function makeNotification(id: string, accountId: string): Promise<void> {
  await prisma.notification.create({
    data: { id: `${NOTIF_PREFIX}${id}`, accountId, titleBn: "Bn title", titleEn: "En title" },
  });
}

async function unread(id: string): Promise<number> {
  return prisma.notification.count({ where: { id: `${NOTIF_PREFIX}${id}`, readAt: null } });
}

describe("markNotificationsReadAction", () => {
  beforeEach(async () => {
    await prisma.notification.deleteMany({ where: { id: { startsWith: NOTIF_PREFIX } } });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { id: { startsWith: NOTIF_PREFIX } } });
  });

  it("clears the signed-in user's unread rows and nobody else's", async () => {
    await makeNotification("1", FIX.userId);
    await makeNotification("2", FIX.ownerId);
    actAs(FIX.userId);

    await markNotificationsReadAction();

    expect(await unread("1")).toBe(0);
    expect(await unread("2")).toBe(1);
  });

  it("is a no-op when signed out", async () => {
    await makeNotification("3", FIX.userId);
    actAs(null);

    await markNotificationsReadAction();

    expect(await unread("3")).toBe(1);
  });
});
