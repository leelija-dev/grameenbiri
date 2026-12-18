"use client";

import { Button, Input, Label } from "@/components";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { receiveBiriAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };

/** Receive finished biri back from a field agent → warehouse IN. */
export function ReceiveBiriForm({
  items,
  warehouses,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
}) {
  const t = useTranslations("Stock");
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [whId, setWhId] = useState(warehouses[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const ready = itemId !== "" && whId !== "" && qty !== "";

  return (
    <form
      action={receiveBiriAction}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-recv-item">{t("fieldItem")}</Label>
          <select
            id="ab-recv-item"
            name="stockItemId"
            value={itemId}
            onChange={(e) => setItemId(e.target.value)}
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
          <Label htmlFor="ab-recv-wh">{t("fieldWarehouse")}</Label>
          <select
            id="ab-recv-wh"
            name="warehouseId"
            value={whId}
            onChange={(e) => setWhId(e.target.value)}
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
          <Label htmlFor="ab-recv-qty">{t("colQty")}</Label>
          <Input
            id="ab-recv-qty"
            name="qty"
            type="text"
            inputMode="decimal"
            step="any"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-recv-agent">{t("fieldAgentName")}</Label>
          <Input id="ab-recv-agent" name="agentName" autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-recv-date">{t("fieldDate")}</Label>
          <Input id="ab-recv-date" name="occurredAt" type="date" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-recv-note">{t("fieldNote")}</Label>
          <Input id="ab-recv-note" name="note" autoComplete="off" />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={!ready}>
          {t("saveReceive")}
        </Button>
      </div>
    </form>
  );
}
