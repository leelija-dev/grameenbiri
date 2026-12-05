"use client";

import { Button, Input } from "@/components";

import { createDispatchAction } from "../actions";

type WhOpt = { id: string; code: string };
type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };

/** Dispatch warehouse→agent stock (formal layer, atomic per submit). */
export function DispatchForm({
  agentId,
  warehouses,
  items,
  labels,
}: {
  agentId: string;
  warehouses: WhOpt[];
  items: ItemOpt[];
  labels: { item: string; qty: string; warehouse: string; add: string; note: string };
}) {
  return (
    <form
      action={createDispatchAction}
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-background p-3"
    >
      <input type="hidden" name="agentId" value={agentId} />
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="dp-wh">
          {labels.warehouse}
        </label>
        <select
          id="dp-wh"
          name="warehouseId"
          className="h-10 rounded-md border border-input bg-background px-2 text-sm"
        >
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.code}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="dp-item">
          {labels.item}
        </label>
        <select
          id="dp-item"
          name="stockItemId"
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
        <label className="text-xs font-medium text-muted-foreground" htmlFor="dp-qty">
          {labels.qty}
        </label>
        <input
          id="dp-qty"
          name="qty"
          type="text" inputMode="decimal"
          min={0}
          step="any"
          required
          className="h-10 w-32 rounded-md border border-input bg-background px-2 font-mono"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-muted-foreground" htmlFor="dp-note">
          {labels.note}
        </label>
        <Input id="dp-note" name="note" autoComplete="off" className="h-10 w-40" />
      </div>
      <Button type="submit">{labels.add}</Button>
    </form>
  );
}
