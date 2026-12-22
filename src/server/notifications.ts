import { prisma } from "@/lib/db";

/**
 * Notification service for the header bell (AppNotification rows).
 *
 * Everything is scoped to ONE accountId: a user must never see another
 * user's rows, and "mark all read" must never touch anyone else's.
 *
 * NOTE: nothing writes to the Notification table yet (the schema and the
 * bell shipped before any producer did), so the bell honestly shows its
 * "all caught up" empty state. This module is the read/write side for
 * whoever adds the first producer (low stock, failed report jobs, ...).
 */

export type NotificationItem = {
  id: string;
  title: string;
  body: string | null;
  read: boolean;
  createdAt: Date;
};

export type NotificationSummary = {
  unreadCount: number;
  /** Newest first, capped at `take`. */
  items: NotificationItem[];
};

const SUMMARY_SELECT = {
  id: true,
  titleBn: true,
  titleEn: true,
  bodyBn: true,
  bodyEn: true,
  readAt: true,
  createdAt: true,
} as const;

/**
 * Unread count + the newest notifications for the signed-in user.
 *
 * `locale` picks which bilingual column is surfaced: the bell renders one
 * language per request, so the choice belongs to the caller (the layout
 * resolves it from the URL), not to the row.
 */
export async function notificationSummary(
  userId: string,
  locale: "bn" | "en",
  take = 10,
): Promise<NotificationSummary> {
  const [unreadCount, rows] = await Promise.all([
    prisma.notification.count({ where: { accountId: userId, readAt: null } }),
    prisma.notification.findMany({
      where: { accountId: userId },
      orderBy: { createdAt: "desc" },
      take,
      select: SUMMARY_SELECT,
    }),
  ]);

  return {
    unreadCount,
    items: rows.map((r) => ({
      id: r.id,
      title: locale === "bn" ? r.titleBn : r.titleEn,
      body: (locale === "bn" ? r.bodyBn : r.bodyEn) ?? null,
      read: r.readAt !== null,
      createdAt: r.createdAt,
    })),
  };
}

/** Stamp every unread row of ONE user. Returns how many rows changed. */
export async function markAllRead(userId: string): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { accountId: userId, readAt: null },
    data: { readAt: new Date() },
  });
  return result.count;
}
