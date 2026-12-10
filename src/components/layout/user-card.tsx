"use client";

import { cn } from "cn";
import { useTranslations } from "next-intl";
import { LogOutIcon } from "lucide-react";

import { Avatar, AvatarFallback } from "../ui/avatar";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { ThemeMenuSub, ThemeToggle } from "../ui/theme-toggle";
import type { AppUser, FormAction } from "./types";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.charAt(0) ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  return (first + last).toUpperCase() || "?";
}

type UserCardProps = {
  user: AppUser;
  signOut: FormAction;
  /** Icon-rail mode: avatar only, sign-out lives in the account menu. */
  collapsed?: boolean;
  /** Renders a theme switch next to sign-out (mobile drawer footer). */
  showThemeToggle?: boolean;
  className?: string;
};

function UserCard({
  user,
  signOut,
  collapsed = false,
  showThemeToggle = false,
  className,
}: UserCardProps) {
  const t = useTranslations("Chrome");
  const initials = initialsOf(user.name);

  if (collapsed) {
    return (
      <div className={cn("flex justify-center py-3", className)}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                aria-label={t("accountMenu", { name: user.name })}
              />
            }
          >
            <Avatar size="sm">
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="right" className="w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                <p className="text-sm font-medium text-foreground">{user.name}</p>
                <p className="text-xs text-muted-foreground">{user.roleLabel}</p>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <ThemeMenuSub />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void signOut(new FormData())}>
              <LogOutIcon aria-hidden="true" />
              <span>{t("signOut")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  return (
    <div className={cn("flex items-center gap-3 px-3 py-3", className)}>
      <Avatar>
        <AvatarFallback>{initials}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{user.name}</span>
        <span className="truncate text-xs text-muted-foreground">{user.roleLabel}</span>
      </div>
      {showThemeToggle ? <ThemeToggle /> : null}
      {/* A real form keeps sign-out working without JavaScript. */}
      <form action={signOut}>
        <Button type="submit" variant="ghost" size="icon-sm" aria-label={t("signOut")}>
          <LogOutIcon aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}

export type { UserCardProps };
export { initialsOf, UserCard };
