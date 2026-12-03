"use client";

import { cn } from "cn";
import { SearchIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { Input } from "../ui/input";
import type { NavSearchItem } from "./nav-utils";

type AppSearchProps = {
  items: NavSearchItem[];
  className?: string;
  /** Override the default "Search employees..." placeholder (per-app copy). */
  placeholder?: string;
};

const MAX_RESULTS = 8;

/**
 * Header search — a jump-to palette over the navigation destinations.
 *
 * Entity search (employees, logs, devices) has no backend endpoint yet; when
 * one ships, swap the result source here without touching the header layout.
 */
function AppSearch({ items, className, placeholder }: AppSearchProps) {
  const t = useTranslations("Chrome");
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q ? items.filter((item) => item.label.toLowerCase().includes(q)) : items;
    return matches.slice(0, MAX_RESULTS);
  }, [items, query]);

  // Keep the keyboard-active option in view while arrowing through the list.
  useEffect(() => {
    if (!open) return;
    document
      .getElementById(`${listId}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId]);

  // ⌘K / Ctrl+K opens the palette from anywhere in the app shell.
  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      inputRef.current?.focus();
      setOpen(true);
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  function go(item: NavSearchItem) {
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
    router.push(item.href);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = results[activeIndex];
      if (item) go(item);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className={cn("relative w-full max-w-md", className)}>
      <SearchIcon
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && results.length > 0 ? `${listId}-option-${activeIndex}` : undefined
        }
        aria-label={t("searchLabel")}
        placeholder={placeholder ?? t("searchPlaceholder")}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={handleKeyDown}
        className="h-9 rounded-full bg-muted/40 ps-9 pe-3 md:text-sm"
      />
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label={t("searchDestinations")}
          className="absolute z-50 mt-1 max-h-80 w-full overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {results.length === 0 ? (
            <div className="px-2 py-3 text-sm text-muted-foreground">{t("noMatches")}</div>
          ) : (
            results.map((item, index) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.href}
                  id={`${listId}-option-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === activeIndex}
                >
                  <button
                    type="button"
                    // Keep focus in the input so the palette stays open on click.
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => go(item)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none",
                      index === activeIndex
                        ? "bg-accent text-accent-foreground"
                        : "text-foreground hover:bg-muted",
                    )}
                  >
                    {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.section ? (
                      <span className="shrink-0 text-xs text-muted-foreground">{item.section}</span>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

export type { AppSearchProps };
export { AppSearch };
