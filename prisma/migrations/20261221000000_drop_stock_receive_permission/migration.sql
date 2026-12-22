-- Client request (2026-12-21): the Packaged Product "Receive a batch" tab is
-- gone, and with it the only guard that ever checked `stock.receive`
-- (createBatchReceiptAction). Nothing posts `from_packaging` any more, so the
-- permission has no code left to enforce it - the RBAC catalog, role matrix
-- and seed drop it in the same change; the rows go here so existing databases
-- match the new catalog (same treatment `register.close` got on 2026-12-19).
--
-- Permission links are plain rows (no append-only trigger covers them), and
-- UserPermission's FK cascades from Permission - deleted explicitly first so
-- the intent is visible in the diff.

DELETE FROM `UserPermission`
WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'stock.receive');

DELETE FROM `RolePermission`
WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'stock.receive');

DELETE FROM `Permission` WHERE `code` = 'stock.receive';
