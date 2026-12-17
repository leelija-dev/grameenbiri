-- Stage 2 of the register removal: the BOOK concept is gone.
--
-- Destructive on purpose (client decision: "migrate then clean") - production
-- holds only DEMO register rows. The weekly DATA model stays: only the book
-- ownership, the book-scoped unique keys and the book payment party go.

-- ---------------------------------------------------------------------------
-- 1. The append-only triggers would reject the cascade delete of the closing
--    snapshots below. Drop them, wipe, then recreate - the policy still guards
--    every closing written from now on.
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS weekly_closing_no_update;
DROP TRIGGER IF EXISTS weekly_closing_no_delete;

-- ---------------------------------------------------------------------------
-- 2. Wipe the register history (children first, for clarity; FKs cascade).
-- ---------------------------------------------------------------------------
DELETE FROM `WeeklyClosing`;
DELETE FROM `RecordMaterial`;
DELETE FROM `RecordPayment`;
DELETE FROM `RecordMovement`;
DELETE FROM `RegisterDailyEntry`;
DELETE FROM `WeeklyRecord`;
DELETE FROM `PaymentRecord` WHERE `partyType` = 'weekly_record';
DELETE FROM `RegisterBook`;

-- ---------------------------------------------------------------------------
-- 3. The permission that assigned books to staff no longer exists.
-- ---------------------------------------------------------------------------
DELETE FROM `UserPermission`
  WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'register.assign_books');
DELETE FROM `RolePermission`
  WHERE `permissionId` IN (SELECT `id` FROM `Permission` WHERE `code` = 'register.assign_books');
DELETE FROM `Permission` WHERE `code` = 'register.assign_books';

-- ---------------------------------------------------------------------------
-- 4. Schema: book ownership out, agent-week uniqueness in.
-- ---------------------------------------------------------------------------
ALTER TABLE `WeeklyRecord` DROP FOREIGN KEY `WeeklyRecord_registerBookId_fkey`;
ALTER TABLE `WeeklyRecord` DROP INDEX `WeeklyRecord_registerBookId_agentId_weekStart_key`;
ALTER TABLE `WeeklyRecord` DROP INDEX `WeeklyRecord_registerBookId_weekStart_recordCode_key`;
ALTER TABLE `WeeklyRecord` DROP COLUMN `registerBookId`;
ALTER TABLE `WeeklyRecord`
  ADD UNIQUE INDEX `WeeklyRecord_agentId_weekStart_key`(`agentId`, `weekStart`);

-- The payment party that pointed at a weekly record is gone (rows deleted
-- above), so the enum value goes with it.
ALTER TABLE `PaymentRecord`
  MODIFY `partyType` ENUM('agent', 'staff') NOT NULL;

DROP TABLE `RegisterBook`;

-- ---------------------------------------------------------------------------
-- 5. Restore the append-only triggers.
-- ---------------------------------------------------------------------------
CREATE TRIGGER weekly_closing_no_update
BEFORE UPDATE ON WeeklyClosing
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'WeeklyClosing snapshots are immutable: UPDATE is not permitted';

CREATE TRIGGER weekly_closing_no_delete
BEFORE DELETE ON WeeklyClosing
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'WeeklyClosing snapshots are immutable: DELETE is not permitted';
