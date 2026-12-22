"use client";

import { Button, Input, Label } from "@/components";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { assignBiriAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };
type AgentOpt = { id: string; code: string; name: string };
/** A recent `biri_received` row the assignment can be booked against. */
type ReceivedOpt = { movementId: string; label: string };

/**
 * Hand received biri to a packaging agent → warehouse OUT (to_packaging).
 * Booking against a received batch is optional: it records WHICH inflow the
 * biri came from, so the Agent Biri ledger can tie the two together.
 */
export function AssignBiriForm({
  items,
  warehouses,
  agents,
  received,
  returnTo,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  agents: AgentOpt[];
  received: ReceivedOpt[];
  /** Where to land after saving: this tab + its filters (the page builds it). */
  returnTo: string;
}) {
  const t = useTranslations("Stock");
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [whId, setWhId] = useState(warehouses[0]?.id ?? "");
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [qty, setQty] = useState("");
  const [from, setFrom] = useState("");
  const ready = itemId !== "" && whId !== "" && agentId !== "" && qty !== "";

  return (
    <form
      action={assignBiriAction}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
    >
      <input type="hidden" name="returnTo" value={returnTo} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-as-agent">{t("fieldPackagingAgent")}</Label>
          <select
            id="ab-as-agent"
            name="packagingAgentId"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-as-from">{t("fieldFromReceived")}</Label>
          <select
            id="ab-as-from"
            name="receivedMovementId"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("fieldFromReceivedNone")}</option>
            {received.map((r) => (
              <option key={r.movementId} value={r.movementId}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ab-as-item">{t("fieldItem")}</Label>
          <select
            id="ab-as-item"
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
          <Label htmlFor="ab-as-wh">{t("fieldWarehouse")}</Label>
          <select
            id="ab-as-wh"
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
          <Label htmlFor="ab-as-qty">{t("colQty")}</Label>
          <Input
            id="ab-as-qty"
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
          <Label htmlFor="ab-as-note">{t("fieldNote")}</Label>
          <Input id="ab-as-note" name="note" autoComplete="off" />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={!ready}>
          {t("saveAssign")}
        </Button>
      </div>
    </form>
  );
}
