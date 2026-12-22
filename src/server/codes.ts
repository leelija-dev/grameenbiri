/**
 * Sequential handle minting for every user-facing `code` column.
 *
 * The app never collects a code (client request 2026-12-22: item, recipe,
 * warehouse and packaging-agent codes are auto-generated), so these helpers
 * are what actually names a new row. They are pure - the caller passes the
 * codes already in the table - so tests pin the sequence without a database.
 *
 * `nextAgentCode` in server/agents used to be the only copy of this logic;
 * it now delegates here, keeping ONE implementation for all five prefixes.
 */

/**
 * Next free sequential handle: `PREFIX-001`, `PREFIX-002`, ... (widens to 4
 * digits past 999). Only `PREFIX-<n>` codes take part in the sequence - hand-
 * entered legacy codes are ignored rather than parsed, so they can never
 * collide with a generated one. A legacy code that DOES match the shape (say
 * `WH-7` typed by hand before this feature) joins the sequence, which is
 * exactly what keeps the generated code unique.
 *
 * @param codes every code in the table - INCLUDING soft-deleted rows, which
 *   keep their unique code forever and would otherwise be minted again.
 */
export function nextSequentialCode(codes: readonly string[], prefix: string): string {
  let max = 0;
  const shape = new RegExp(`^${prefix}-(\\d+)$`);
  for (const code of codes) {
    const m = shape.exec(code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(3, "0")}`;
}

/** Prisma's unique-constraint violation (the code columns are `@unique`). */
export function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";
}
