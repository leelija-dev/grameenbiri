"use client";

import { Button, Input, Label } from "@/components";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { createBatchReceiptAction } from "./actions";

type ItemOpt = { id: string; code: string; nameEn: string; uomId: string };
type WhOpt = { id: string; code: string };
type AgentOpt = { id: string; code: string; name: string };
type AssignmentOpt = { id: string; label: string };

/**
 * Batch receipt (Stock → Packaged Product): a batch of finished product
 * arriving back from the packaging agent → warehouse IN. Choosing an open
 * assignment fulfils it (open → completed) in the same transaction, so the
 * Agent Biri menu can never show it as still outstanding.
 */
export function BatchReceiptForm({
  items,
  warehouses,
  agents,
  assignments,
  defaultItemId,
}: {
  items: ItemOpt[];
  warehouses: WhOpt[];
  agents: AgentOpt[];
  assignments: AssignmentOpt[];
  defaultItemId?: string;
}) {
  const t = useTranslations("Stock");
  const [itemId, setItemId] = useState(defaultItemId ?? items[0]?.id ?? "");
  const [whId, setWhId] = useState(warehouses[0]?.id ?? "");
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [assignmentId, setAssignmentId] = useState("");
  const [qty, setQty] = useState("");
  const ready = itemId !== "" && whId !== "" && qty !== "";

  return (
    <form
      action={createBatchReceiptAction}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bp-date">{t("fieldDate")}</Label>
          <Input id="bp-date" name="entryDate" type="date" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bp-batch">{t("fieldBatchNo")}</Label>
          <Input id="bp-batch" name="batchNo" autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bp-item">{t("fieldItem")}</Label>
          <select
            id="bp-item"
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
          <Label htmlFor="bp-wh">{t("fieldWarehouse")}</Label>
          <select
            id="bp-wh"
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
          <Label htmlFor="bp-qty">{t("colQty")}</Label>
          <Input
            id="bp-qty"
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
          <Label htmlFor="bp-agent">{t("fieldPackagingAgent")}</Label>
          <select
            id="bp-agent"
            name="packagingAgentId"
            value={agentId}
            onChange={(e) => setAgentId(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("fieldPackagingAgentNone")}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} — {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="bp-assignment">{t("fieldAgainstAssignment")}</Label>
          <select
            id="bp-assignment"
            name="assignmentId"
            value={assignmentId}
            onChange={(e) => setAssignmentId(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{t("fieldAgainstAssignmentNone")}</option>
            {assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="bp-note">{t("fieldNote")}</Label>
          <Input id="bp-note" name="note" autoComplete="off" />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={!ready}>
          {t("saveBatchReceipt")}
        </Button>
      </div>
    </form>
  );
}
