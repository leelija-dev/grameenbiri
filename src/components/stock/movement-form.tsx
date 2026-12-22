"use client";

import { Button, Input, Label } from "@/components";
import { parseNum } from "@/lib/format";
import { Num } from "@/components/num";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import {
  sumMixedToBase,
  uomsForItem,
  type ConversionEdge,
} from "@/server/stock/uom";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type UomOpt = { id: string; code: string };
type WhOpt = { id: string; code: string };

/**
 * Manual movement kinds. `from_packaging` is deliberately absent: that
 * movement was posted by the Packaged Product batch receipt, which is gone
 * (2026-12-21) - letting one be typed here would double-count packaged
 * stock. `biri_received` and `to_packaging` are absent too - they belong to
 * the Agent Biri menu's own forms. Callers pass an explicit `kinds` list, so
 * a menu can only ever post the movements it owns.
 */
const ALL_KINDS = [
  "opening",
  "purchase",
  "mix_in",
  "mix_out",
  "to_agent",
  "from_agent",
  "to_packaging",
  "return",
  "adjustment",
] as const;

const KIND_LABEL: Record<string, string> = {
  opening: "kindOpening",
  purchase: "kindPurchase",
  mix_in: "kindMixIn",
  mix_out: "kindMixOut",
  to_agent: "kindToAgent",
  from_agent: "kindFromAgent",
  to_packaging: "kindToPackaging",
  return: "kindReturn",
  adjustment: "kindAdjustment",
};

/** in = adds stock, out = removes, signed = adjustment (negative removes). */
function directionOf(kind: string): "in" | "out" | "signed" {
  if (kind === "adjustment") return "signed";
  return ["mix_out", "to_agent", "to_packaging"].includes(kind) ? "out" : "in";
}

/**
 * Movement entry form (PLAN M3). Mixed-UoM lines ("2 bag + 300 g") are
 * summed to the item's base UoM client-side for the LIVE preview only -
 * the server recomputes everything and owns the transaction.
 *
 * `kinds` scopes the type dropdown to the movements the hosting menu owns
 * (the stock split), and `action` is that menu's server action, so a form
 * rendered under Stock → Raw Material can never post a movement kind from
 * another menu's pipeline.
 */
export function MovementForm({
  items,
  warehouses,
  uoms,
  edges,
  balances,
  kinds = ALL_KINDS,
  action,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  uoms: UomOpt[];
  edges: ConversionEdge[];
  balances: Record<string, number>;
  kinds?: readonly string[];
  action: (formData: FormData) => void | Promise<void>;
}) {
  const t = useTranslations("Stock");
  const [kind, setKind] = useState<string>(kinds[0] ?? "opening");
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [lines, setLines] = useState<{ uomId: string; qty: string }[]>([
    { uomId: items[0]?.uomId ?? "", qty: "" },
  ]);

  const item = items.find((i) => i.id === itemId);
  const global = useMemo(() => edges.filter((e) => !e.stockItemId), [edges]);
  const byItem = useMemo(() => edges.filter((e) => e.stockItemId), [edges]);

  const reachable = useMemo(() => {
    if (!item) return uoms;
    return uomsForItem(item.id, item.uomId, uoms, global, byItem);
  }, [item, uoms, global, byItem]);

  const direction = directionOf(kind);
  const preview = useMemo(() => {
    if (!item) return null;
    const numeric = lines.map((l) => ({ uomId: l.uomId, qty: parseNum(l.qty) || 0 }));
    const summed = sumMixedToBase(numeric, item.uomId, item.id, global, byItem);
    if ("error" in summed) return { error: summed.error as string };
    const balance = balances[`${itemId}>${warehouseId}`] ?? 0;
    const after =
      direction === "in"
        ? balance + summed.total
        : direction === "out"
          ? balance - summed.total
          : balance + summed.total;
    const insufficient = direction === "out" && summed.total > balance;
    const negative = after < 0;
    return { total: summed.total, balance, after, insufficient, negative };
  }, [lines, item, itemId, warehouseId, direction, balances, global, byItem]);

  const setLine = (i: number, patch: Partial<{ uomId: string; qty: string }>) =>
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const errText = (code: string) =>
    code === "insufficient"
      ? t("errInsufficient")
      : code === "no_path"
        ? t("errNoPath")
        : code === "bad_qty"
          ? t("errBadQty")
          : code === "item_inactive"
            ? t("errInactive")
            : t("errEmpty");

  return (
    // No card styling: the hosting panel puts this form in a Dialog, whose
    // popup already provides the surface (same as create-recipe-dialog).
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mv-kind">{t("fieldKindMove")}</Label>
          <select
            id="mv-kind"
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t((KIND_LABEL[k] ?? "kindOpening") as "kindOpening")}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mv-item">{t("fieldItem")}</Label>
          <select
            id="mv-item"
            name="stockItemId"
            value={itemId}
            onChange={(e) => {
              setItemId(e.target.value);
              const next = items.find((i) => i.id === e.target.value);
              setLines([{ uomId: next?.uomId ?? "", qty: "" }]);
            }}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.code} — {i.nameEn}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mv-wh">{t("fieldWarehouse")}</Label>
          <select
            id="mv-wh"
            name="warehouseId"
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Mixed-UoM lines */}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("fieldQtyLines")}</legend>
        {lines.map((line, i) => (
          <div key={i} className="flex items-center gap-2">
            <select
              name="uom"
              value={line.uomId}
              onChange={(e) => setLine(i, { uomId: e.target.value })}
              aria-label={t("colUom")}
              className="h-10 w-32 rounded-md border border-input bg-background px-2 text-sm"
            >
              {reachable.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code}
                </option>
              ))}
            </select>
            <Input
              name="qty"
              type="text"
              inputMode="decimal"
              step="any"
              value={line.qty}
              onChange={(e) => setLine(i, { qty: e.target.value })}
              placeholder="0"
              aria-label={t("colQty")}
              className="flex-1"
            />
            {lines.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
              >
                {t("removeLine")}
              </Button>
            ) : null}
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setLines((prev) => [...prev, { uomId: item?.uomId ?? "", qty: "" }])}
        >
          + {t("addLine")}
        </Button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mv-date">{t("fieldDate")}</Label>
          <Input id="mv-date" name="occurredAt" type="date" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mv-note">{t("fieldNote")}</Label>
          <Input id="mv-note" name="note" autoComplete="off" />
        </div>
      </div>

      {/* Live preview (server recomputes on submit) */}
      {preview ? (
        <div className="rounded-xl border border-border bg-background p-3 text-sm">
          {preview.error ? (
            <p className="text-destructive">{errText(preview.error.startsWith("no_path") ? "no_path" : preview.error)}</p>
          ) : (
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                {t("previewBalance")}:{" "}
                <strong className="font-mono">{<Num value={(preview.balance) ?? 0} />}</strong>
              </span>
              <span>
                {t("colQty")}: <strong className="font-mono">{<Num value={(preview.total) ?? 0} />}</strong>
              </span>
              <span>
                {t("previewAfter")}:{" "}
                <strong
                  className={`font-mono ${preview.insufficient || preview.negative ? "text-destructive" : ""}`}
                >
                  {<Num value={(preview.after) ?? 0} />}
                </strong>
              </span>
              {preview.insufficient ? (
                <span className="text-destructive">{t("errInsufficient")}</span>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      <div className="flex justify-end">
        <Button type="submit" disabled={preview?.error != null || preview?.insufficient}>
          {t("recordMovement")}
        </Button>
      </div>
    </form>
  );
}
