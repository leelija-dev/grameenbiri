import { prisma } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import {
  applyMovement,
  prepareMovement,
  type PreparedMovement,
} from "@/server/stock/movements";

/**
 * Agent dispatches (PLAN §5.4 / M6) - the FORMAL warehouse→agent layer.
 * Independent of the register sheet's আমাক/পাওয়া rows (client decision
 * 2026-12-04): dispatches move real warehouse stock (atomic outflow) and
 * track material returns; the sheet rows feed the খরচ/জের math.
 *
 * Agents normally return BIRI (recorded as register production), not raw
 * material - material returns are the exceptional case this tracks.
 */

export class DispatchError extends Error {
  constructor(public code: "missing" | "not_open" | "bad_qty" | "already_returned") {
    super(code);
    this.name = "DispatchError";
  }
}

export type DispatchItemInput = { stockItemId: string; qty: number };

export type CreateDispatchInput = {
  agentId: string;
  warehouseId: string;
  items: DispatchItemInput[];
  note?: string | null;
  actorId?: string | null;
};

/** All-or-nothing: every item's outflow + the dispatch rows commit together. */
export async function createDispatch(input: CreateDispatchInput): Promise<{ dispatchId: string }> {
  if (input.items.length === 0) throw new DispatchError("bad_qty");
  for (const item of input.items) {
    if (!Number.isFinite(item.qty) || item.qty <= 0) throw new DispatchError("bad_qty");
  }
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, deletedAt: null },
    select: { id: true, code: true },
  });
  if (!agent) throw new DispatchError("missing");

  const dispatchId = await prisma.$transaction(async (tx) => {
    // Row first so movements can be stamped with refId at INSERT time
    // (StockMovement is append-only - no post-insert UPDATE allowed).
    const dispatch = await tx.agentDispatch.create({
      data: { agentId: input.agentId, note: input.note ?? null },
      select: { id: true },
    });

    const prepared: PreparedMovement[] = [];
    for (const item of input.items) {
      const prep = await prepareMovement({
        kind: "to_agent",
        stockItemId: item.stockItemId,
        warehouseId: input.warehouseId,
        lines: [{ uomId: (await uomOf(item.stockItemId)) ?? "", qty: item.qty }],
        note: input.note ?? null,
        enteredById: input.actorId ?? null,
        refType: "agent_dispatch",
        refId: dispatch.id,
      });
      prepared.push(prep);
    }

    for (const p of prepared) {
      await applyMovement(tx, p);
      await tx.agentDispatchItem.create({
        data: { dispatchId: dispatch.id, stockItemId: p.itemId, qtySent: p.qty },
      });
    }
    return dispatch.id;
  });

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "agent_dispatch_created",
    entity: "agent_dispatch",
    entityId: dispatchId,
    after: {
      agent: agent.code,
      items: (await prisma.agentDispatchItem.findMany({
        where: { dispatchId },
        include: { stockItem: { select: { code: true } } },
      })).map((i) => ({ item: i.stockItem.code, qty: Number(i.qtySent) })),
    },
  });
  return { dispatchId };
}

async function uomOf(stockItemId: string): Promise<string | null> {
  const item = await prisma.stockItem.findUnique({
    where: { id: stockItemId },
    select: { uomId: true },
  });
  return item?.uomId ?? null;
}

/**
 * Record a MATERIAL return against one dispatch item: inflow movement +
 * qtyReturned accumulation + status refresh (open → partial → closed).
 */
export async function recordMaterialReturn(
  input: { dispatchId: string; stockItemId: string; qty: number; actorId?: string | null },
): Promise<{ movementId: string; status: string }> {
  if (!Number.isFinite(input.qty) || input.qty <= 0) throw new DispatchError("bad_qty");
  const dispatch = await prisma.agentDispatch.findUnique({
    where: { id: input.dispatchId },
    include: { items: true, agent: { select: { code: true } } },
  });
  if (!dispatch) throw new DispatchError("missing");
  if (dispatch.status === "closed") throw new DispatchError("not_open");

  const item = dispatch.items.find((i) => i.stockItemId === input.stockItemId);
  if (!item) throw new DispatchError("missing");
  const already = Number(item.qtyReturned);
  const remaining = Number(item.qtySent) - already;
  if (input.qty > remaining + 1e-9) throw new DispatchError("already_returned");

  // Warehouse for the inflow: dispatch items don't store it - find the
  // movement that created this dispatch (same item, refId = dispatch).
  const origin = await prisma.stockMovement.findFirst({
    where: { refType: "agent_dispatch", refId: input.dispatchId, stockItemId: input.stockItemId },
    select: { warehouseId: true },
  });
  if (!origin) throw new DispatchError("missing");

  const prepared = await prepareMovement({
    kind: "from_agent",
    stockItemId: input.stockItemId,
    warehouseId: origin.warehouseId,
    lines: [{ uomId: (await uomOf(input.stockItemId)) ?? "", qty: input.qty }],
    enteredById: input.actorId ?? null,
    note: `return: ${dispatch.agent.code}`,
  });

  const result = await prisma.$transaction(async (tx) => {
    const { movementId: mid } = await applyMovement(tx, prepared);
    await tx.agentDispatchItem.update({
      where: { id: item.id },
      data: { qtyReturned: already + input.qty, returnDate: new Date() },
    });
    const fresh = await tx.agentDispatchItem.findMany({ where: { dispatchId: input.dispatchId } });
    const allReturned = fresh.every((i) => Number(i.qtyReturned) >= Number(i.qtySent) - 1e-9);
    const anyReturned = fresh.some((i) => Number(i.qtyReturned) > 0);
    const status = allReturned ? "closed" : anyReturned ? "partial" : "open";
    await tx.agentDispatch.update({
      where: { id: input.dispatchId },
      data: { status },
    });
    return { movementId: mid, status };
  });

  await recordAudit({
    accountId: input.actorId ?? null,
    action: "agent_material_returned",
    entity: "agent_dispatch",
    entityId: input.dispatchId,
    after: { stockItemId: input.stockItemId, qty: input.qty, status: result.status },
  });
  return result;
}

export async function listDispatches(agentId?: string, take = 50, skip = 0) {
  return prisma.agentDispatch.findMany({
    where: agentId ? { agentId } : {},
    orderBy: { dispatchedAt: "desc" },
    take,
    skip,
    include: {
      agent: { select: { code: true, name: true } },
      items: {
        include: {
          stockItem: { select: { code: true, nameEn: true, uom: { select: { code: true } } } },
        },
      },
    },
  });
}
