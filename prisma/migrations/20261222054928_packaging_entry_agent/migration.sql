-- Daily entries become packaging-agent wise (client request 2026-12-22):
-- the register moved off the /packaging-agents landing page onto each
-- agent's statement (in place of the Receipts tab), so a row now belongs to
-- exactly one agent and the running-balance chain is per agent.
--
-- PRE-DEPLOY CHECK (run against PROD before merging this to main):
--
--   SELECT COUNT(*) FROM PackagingEntry;                    -- rows to backfill
--   SELECT COUNT(*) FROM PackagingAgent WHERE deletedAt IS NULL;  -- live agents
--
--  * 0 entries               -> nothing to backfill; safe.
--  * 1 live agent            -> the old global chain IS that agent's chain
--                               (this is the state dev was in: 2 entries,
--                               exactly one live agent PA-001).
--  * >1 live agents          -> the old data has NO per-agent split to
--                               recover; this migration assigns every row to
--                               the OLDEST agent. Decide the real split by
--                               hand FIRST (per-agent UPDATEs), then deploy.
--  * entries + 0 live agents -> falls back to the oldest agent INCLUDING a
--                               soft-deleted one (data preserved, NOT NULL
--                               holds). Only when there is literally no
--                               PackagingAgent row at all does the ALTER
--                               below fail - which is correct: entries
--                               cannot exist without any agent history.
--
-- Dev held 2 entries and exactly ONE live packaging agent (PA-001 "Haider",
-- cmxsrhm6q0002d8ty0ebky9yl): every existing row is theirs, which keeps the
-- balances already stored correct. The column is added nullable so the
-- backfill can run first, then tightened to NOT NULL.

ALTER TABLE `PackagingEntry` ADD COLUMN `packagingAgentId` VARCHAR(191) NULL;

UPDATE `PackagingEntry`
 SET `packagingAgentId` = COALESCE(
    (SELECT `id` FROM `PackagingAgent`
      WHERE `deletedAt` IS NULL
      ORDER BY `createdAt` ASC
      LIMIT 1),
    (SELECT `id` FROM `PackagingAgent`
      ORDER BY `createdAt` ASC
      LIMIT 1)
  );

ALTER TABLE `PackagingEntry` MODIFY `packagingAgentId` VARCHAR(191) NOT NULL;

CREATE INDEX `PackagingEntry_packagingAgentId_entryDate_idx`
  ON `PackagingEntry`(`packagingAgentId`, `entryDate`);

ALTER TABLE `PackagingEntry`
  ADD CONSTRAINT `PackagingEntry_packagingAgentId_fkey`
  FOREIGN KEY (`packagingAgentId`) REFERENCES `PackagingAgent`(`id`)
  ON DELETE RESTRICT ON UPDATE CASCADE;
