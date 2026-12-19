"use client";

import { useState } from "react";

import { deleteMovementAction, updateMovementAction } from "@/app/[locale]/(app)/agents/actions";
import { Badge } from "@/components";

/**
 * One row of the Movements list: read-only until Edit is pressed, then an
 * inline qty/note form. Saving posts the qty delta as a compensating stock
 * movement and badges the row as corrected; Delete reverses whatever the row
 * moved out of the warehouse first. Both are plain server-action forms - no
 * confirmation dialog (the client asked for edits to just happen).
 */
export function MovementRow({
  movement,
  agentId,
  returnTo,
  canEdit,
  kindLabel,
  correctedLabel,
  editLabel,
  deleteLabel,
  saveLabel,
  cancelLabel,
  qtyLabel,
  noteLabel,
}: {
  movement: {
    id: string;
    kind: string;
    quantity: number;
    note: string | null;
    correctedAt: string | null;
    stockItem: { code: string; nameEn: string };
  };
  agentId: string;
  returnTo: string;
  canEdit: boolean;
  kindLabel: string;
  correctedLabel: string;
  editLabel: string;
  deleteLabel: string;
  saveLabel: string;
  cancelLabel: string;
  qtyLabel: string;
  noteLabel: string;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
      <span>
        <Badge variant="secondary" className="mr-2">
          {kindLabel}
        </Badge>
        <span className="font-mono text-xs text-muted-foreground">{movement.stockItem.code}</span>{" "}
        {movement.stockItem.nameEn}
        {movement.note ? (
          <span className="ml-2 text-xs text-muted-foreground">— {movement.note}</span>
        ) : null}
        {movement.correctedAt ? (
          <Badge variant="outline" className="ml-2 text-[10px]">
            {correctedLabel}
          </Badge>
        ) : null}
      </span>

      {editing ? (
        <form
          action={updateMovementAction}
          className="flex flex-wrap items-center gap-2"
        >
          <input type="hidden" name="movementId" value={movement.id} />
          <input type="hidden" name="agentId" value={agentId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <label className="sr-only" htmlFor={`qty-${movement.id}`}>
            {qtyLabel}
          </label>
          <input
            id={`qty-${movement.id}`}
            name="qty"
            type="text"
            inputMode="decimal"
            step="any"
            min={0}
            defaultValue={movement.quantity}
            className="h-9 w-28 rounded-md border border-input bg-background px-2 font-mono text-right"
          />
          <label className="sr-only" htmlFor={`note-${movement.id}`}>
            {noteLabel}
          </label>
          <input
            id={`note-${movement.id}`}
            name="note"
            defaultValue={movement.note ?? ""}
            className="h-9 w-40 rounded-md border border-input bg-background px-2 text-sm"
          />
          <button
            type="submit"
            className="h-9 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            {saveLabel}
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="h-9 rounded-md border border-border px-3 text-xs"
          >
            {cancelLabel}
          </button>
        </form>
      ) : (
        <span className="flex items-center gap-3">
          <span className="font-mono">{movement.quantity}</span>
          {canEdit ? (
            <>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="h-8 rounded-md border border-border px-2.5 text-xs"
              >
                {editLabel}
              </button>
              <form action={deleteMovementAction}>
                <input type="hidden" name="movementId" value={movement.id} />
                <input type="hidden" name="agentId" value={agentId} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <button
                  type="submit"
                  className="h-8 rounded-md border border-destructive/40 px-2.5 text-xs text-destructive hover:bg-destructive/10"
                >
                  {deleteLabel}
                </button>
              </form>
            </>
          ) : null}
        </span>
      )}
    </li>
  );
}
