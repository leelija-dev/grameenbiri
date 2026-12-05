/**
 * UoM conversion resolution (PLAN §5.2 / M3).
 *
 * Conversions form a small graph: global rows (stockItemId = null) plus
 * item-specific rows that OVERRIDE the global edge for that item (Packet A
 * = 10 pic vs Packet B = 14 pic). Conversions may be stored one-way; the
 * reverse direction uses the inverse factor. Chaining is supported
 * (bag -> packet -> pic).
 *
 * All math happens in JS numbers but every value is rounded to the storage
 * precision (3 dp for quantities, 6 dp for factors) at the boundary, and the
 * DB column is DECIMAL - no float ever persists.
 */

export type ConversionEdge = {
  stockItemId: string | null;
  fromUomId: string;
  toUomId: string;
  factor: number;
};

export type UomNode = { id: string; code: string };

const QTY_EPS = 1e-9;

/** Round to storage precision (DECIMAL 18,3). */
export function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Round a conversion factor (DECIMAL 18,6). */
export function roundFactor(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Item-aware edge lookup: item-specific rows win over global rows for the
 * same (from, to) pair.
 */
function edgeMapForItem(
  itemId: string,
  global: ConversionEdge[],
  byItem: ConversionEdge[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of global) map.set(`${e.fromUomId}>${e.toUomId}`, e.factor);
  for (const e of byItem) {
    if (e.stockItemId === itemId) map.set(`${e.fromUomId}>${e.toUomId}`, e.factor);
  }
  return map;
}

/**
 * Convert `qty` between UoMs for a specific item. Returns null when no path
 * exists (caller must reject the input rather than guess).
 */
export function convertQty(
  qty: number,
  fromUomId: string,
  toUomId: string,
  itemId: string,
  global: ConversionEdge[],
  byItem: ConversionEdge[],
): number | null {
  if (fromUomId === toUomId) return roundQty(qty);
  const edges = edgeMapForItem(itemId, global, byItem);

  // BFS over directed edges (both stored direction and inverse).
  const visited = new Set<string>([fromUomId]);
  const queue: { uom: string; factor: number }[] = [{ uom: fromUomId, factor: 1 }];
  while (queue.length > 0) {
    const { uom, factor } = queue.shift()!;
    for (const [key, fwd] of edges) {
      const [a, b] = key.split(">");
      let neighbour: string | null = null;
      let next: number | null = null;
      if (a === uom && !visited.has(b)) {
        neighbour = b;
        next = factor * fwd;
      } else if (b === uom && !visited.has(a)) {
        neighbour = a;
        next = factor / fwd;
      }
      if (neighbour === null || next === null) continue;
      if (neighbour === toUomId) return roundQty(qty * next);
      visited.add(neighbour);
      queue.push({ uom: neighbour, factor: next });
    }
  }
  return null;
}

/**
 * Sum a mixed-UoM input (e.g. [{bag, 2}, {gram, 300}]) into the item's
 * base UoM. Throws when any line cannot be converted.
 */
export function sumMixedToBase(
  lines: { uomId: string; qty: number }[],
  baseUomId: string,
  itemId: string,
  global: ConversionEdge[],
  byItem: ConversionEdge[],
): { total: number; perLine: { uomId: string; qty: number; baseQty: number }[] } | { error: string } {
  if (lines.length === 0) return { error: "empty" };
  const perLine: { uomId: string; qty: number; baseQty: number }[] = [];
  let total = 0;
  for (const line of lines) {
    // NaN/Infinity never compare equal to 0, so without this a bad parse
    // (e.g. Number("৭")) would skip the continue, poison `total`, and reach
    // the DB as NULL. Reject loudly instead.
    if (!Number.isFinite(line.qty)) return { error: "bad_qty" };
    if (line.qty === 0) continue; // sign preserved: adjustments may be negative
    const base = convertQty(line.qty, line.uomId, baseUomId, itemId, global, byItem);
    if (base === null) return { error: `no_path:${line.uomId}` };
    perLine.push({ uomId: line.uomId, qty: line.qty, baseQty: base });
    total += base;
  }
  if (perLine.length === 0) return { error: "empty" };
  return { total: roundQty(total), perLine };
}

/** All UoMs reachable for an item (base + anything with an edge). */
export function uomsForItem(
  itemId: string,
  baseUomId: string,
  all: UomNode[],
  global: ConversionEdge[],
  byItem: ConversionEdge[],
): UomNode[] {
  const edges = edgeMapForItem(itemId, global, byItem);
  const reachable = new Set<string>([baseUomId]);
  // Two passes cover chains up to depth 2 (bag->packet->pic); repeat until
  // stable for safety (the graph is tiny).
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key] of edges) {
      const [a, b] = key.split(">");
      if (reachable.has(a) && !reachable.has(b)) {
        reachable.add(b);
        changed = true;
      }
      if (reachable.has(b) && !reachable.has(a)) {
        reachable.add(a);
        changed = true;
      }
    }
  }
  return all.filter((u) => reachable.has(u.id));
}

export const hasQty = (value: number): boolean => !Number.isNaN(value) && Math.abs(value) > QTY_EPS;
