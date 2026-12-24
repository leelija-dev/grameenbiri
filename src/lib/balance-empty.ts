/**
 * Why a balance menu has nothing to show.
 *
 * Every balance menu renders `active items x active warehouses`, filtered to
 * the kinds it owns (finished for Product, brand for Packaged, raw/blend for
 * Raw material). So an empty list has exactly three causes, and the message
 * must name the real one - production shipped "No items yet - create items
 * first." while an item very much existed, just not of the kind the tab
 * wanted (live finding 2026-12-24).
 */
export type BalanceSetup = {
  /** At least one active warehouse - without one no row can exist at all. */
  hasWarehouse: boolean;
  /** Active, non-deleted items of any kind. */
  itemCount: number;
  /** Active, non-deleted items of the kinds this menu shows. */
  kindCount: number;
};

export type BalanceEmptyTexts = {
  /** No warehouse anywhere. */
  warehouse: string;
  /** No items at all. */
  none: string;
  /** Items exist, but none of the kind this menu needs (uses {kind}). */
  kind: string;
};

/**
 * Pick the message for an empty balance list. `kindCount > 0` with a warehouse
 * cannot be empty, so that combination falls through to the kind message - it
 * is the safest of the three to show rather than an unreachable branch.
 */
export function balanceEmptyText(setup: BalanceSetup, texts: BalanceEmptyTexts): string {
  if (!setup.hasWarehouse) return texts.warehouse;
  if (setup.itemCount === 0) return texts.none;
  if (setup.kindCount === 0) return texts.kind;
  return texts.kind;
}
