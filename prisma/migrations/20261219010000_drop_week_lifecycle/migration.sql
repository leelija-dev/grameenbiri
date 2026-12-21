-- Client decision (2026-12-19): weeks NEVER freeze. Final-save / close /
-- reopen are gone from the product; জের carry-forward, DUE and settlement are
-- computed LIVE from the previous week's current data at read time
-- (`liveFootersForAgent` in src/server/registers/records.ts). So:
--
--   * RecordMovement carry rows (kind=opening, note=carry-forward) are now
--     derived, not stored. They are register-level rows that never touched
--     stock, and RecordMovement has no append-only trigger (verified:
--     triggers cover AuditLog, StockMovement, WeeklyClosing only), so a
--     plain DELETE is legal and corrects every existing week at once.
--   * RecordMaterial (per-material footer rows, written only by closeRecord)
--     and WeeklyClosing (close snapshots, read only by carry-forward/DUE/
--     settlement) are dead rows. DROP TABLE takes WeeklyClosing's
--     append-only triggers with it.
--   * WeeklyRecord loses its lifecycle columns and status index.
--
-- Pre-launch database (no production history); remaining rows are dev/test
-- fixtures whose values are recomputed live after this migration.

DELETE FROM `RecordMovement`
WHERE `kind` = 'opening' AND `note` = 'carry-forward';

DROP TABLE `RecordMaterial`;
DROP TABLE `WeeklyClosing`;

ALTER TABLE `WeeklyRecord`
  DROP INDEX `WeeklyRecord_status_weekStart_idx`,
  DROP COLUMN `status`,
  DROP COLUMN `openingSource`,
  DROP COLUMN `isFinal`,
  DROP COLUMN `finalAt`,
  DROP COLUMN `finalById`,
  DROP COLUMN `closedAt`;

-- `register.close` has no guard left (nothing enforces it anymore), so the
-- RBAC catalog, role matrix and seed drop it in the same change; the rows go
-- here so existing databases match the new catalog.
DELETE FROM `RolePermission`
WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'register.close');
DELETE FROM `Permission` WHERE `code` = 'register.close';
