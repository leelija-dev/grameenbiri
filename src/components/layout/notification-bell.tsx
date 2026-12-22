"use client";

import { cn } from "cn";
import { BellIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import type { AppNotification, FormAction } from "./types";

type NotificationBellProps = {
  unreadCount: number;
  /** Most recent notifications, newest first. */
  items: AppNotification[];
  viewAllHref?: string;
  onMarkAllRead?: FormAction;
  className?: string;
};

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;

function formatTime(
  t: (key: string, values?: Record<string, number>) => string,
  iso: string,
): string {
  const date = new Date(iso);
  const elapsedMinutes = Math.floor((Date.now() - date.getTime()) / 60_000);

  if (elapsedMinutes < 1) return t("justNow");
  if (elapsedMinutes < MINUTES_PER_HOUR) return t("minutesAgo", { count: elapsedMinutes });

  const elapsedHours = Math.floor(elapsedMinutes / MINUTES_PER_HOUR);
  if (elapsedHours < HOURS_PER_DAY) return t("hoursAgo", { count: elapsedHours });

  const elapsedDays = Math.floor(elapsedHours / HOURS_PER_DAY);
  if (elapsedDays < DAYS_PER_WEEK) return t("daysAgo", { count: elapsedDays });

  return date.toLocaleDateString();
}

function NotificationBell({
  unreadCount,
  items,
  viewAllHref,
  onMarkAllRead,
  className,
}: NotificationBellProps) {
  const t = useTranslations("Chrome");
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        // A real <button>: the trigger's native-button assumption warns when
        // `render` targets a composed component instead of an element.
        render={
          <button
            type="button"
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon" }),
              "relative",
              className,
            )}
            aria-label={t("notificationsAria", { count: unreadCount })}
          />
        }
      >
        <BellIcon className="size-5" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive ring-2 ring-background" />
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        // w-80 (320px) anchored to a trigger that sits ~86px short of the
        // right edge landed the box 5-6px from the LEFT edge on a 412/360px
        // phone (the modal audit requires >=8px). 256px keeps >=18px on
        // both test viewports; the max-w caps anything narrower.
        className="w-64 max-w-[calc(100vw-2rem)] p-0"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-sm font-semibold text-foreground">{t("notifications")}</p>
          {unreadCount > 0 ? (
            <Badge variant="warning">{t("unreadBadge", { count: unreadCount })}</Badge>
          ) : null}
        </div>
        <div className="max-h-80 overflow-y-auto">
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t("allCaughtUp")}
            </p>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex gap-3 border-b border-border px-4 py-3 last:border-b-0"
              >
                <span
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    item.read ? "bg-muted-foreground/40" : "bg-primary",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                  {item.body ? (
                    <p className="line-clamp-2 text-xs text-muted-foreground">{item.body}</p>
                  ) : null}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatTime(t, item.createdAt)}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
        {onMarkAllRead || viewAllHref ? (
          <div className="flex items-center justify-between border-t border-border px-2 py-2">
            {onMarkAllRead && unreadCount > 0 ? (
              <form action={onMarkAllRead} className="contents">
                <Button type="submit" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                  {t("markAllRead")}
                </Button>
              </form>
            ) : (
              <span />
            )}
            {viewAllHref ? (
              // A real link: Button's nativeButton handling would stamp
              // role="button" onto a navigation anchor.
              <Link
                href={viewAllHref}
                onClick={() => setOpen(false)}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
              >
                {t("viewAll")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export type { NotificationBellProps };
export { NotificationBell };
