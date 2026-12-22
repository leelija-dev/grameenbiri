-- Client request (2026-12-21): the whole agent settlement feature is gone.
-- The Weekly statement block, the Settle action and the settlement history
-- are off /agent-report, `agent_statement` is off /reports, and nothing
-- enforces `agent.settlement_write` any more - so the RBAC catalog, role
-- matrix and seed drop that permission in the same change (same treatment
-- `register.close` got on 2026-12-19 and `stock.receive` on 2026-12-21).
--
-- AgentSettlement held the immutable per-week snapshots (the audit trail for
-- settling). No append-only trigger covers it - triggers exist on AuditLog,
-- StockMovement and WeeklyClosing only - so a plain DROP TABLE is legal.
-- Historical `agent_settled` rows in AuditLog deliberately STAY: that table
-- is trigger-blocked from DELETE and the log is append-only by design.
--
-- Permission links are plain rows (no append-only trigger covers them), and
-- UserPermission's FK cascades from Permission - deleted explicitly first so
-- the intent is visible in the diff.

DROP TABLE `AgentSettlement`;

DELETE FROM `UserPermission`
WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'agent.settlement_write');

DELETE FROM `RolePermission`
WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'agent.settlement_write');

DELETE FROM `Permission` WHERE `code` = 'agent.settlement_write';
