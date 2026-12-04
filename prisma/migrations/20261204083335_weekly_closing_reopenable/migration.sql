-- DropForeignKey
ALTER TABLE `WeeklyClosing` DROP FOREIGN KEY `WeeklyClosing_weeklyRecordId_fkey`;

-- DropIndex
DROP INDEX `WeeklyClosing_weeklyRecordId_key` ON `WeeklyClosing`;

-- CreateIndex
CREATE INDEX `WeeklyClosing_weeklyRecordId_computedAt_idx` ON `WeeklyClosing`(`weeklyRecordId`, `computedAt`);

-- Re-addForeignKey
ALTER TABLE `WeeklyClosing` ADD CONSTRAINT `WeeklyClosing_weeklyRecordId_fkey` FOREIGN KEY (`weeklyRecordId`) REFERENCES `WeeklyRecord`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- NOTE: the auto-generated version of this migration also tried to re-add
-- PaymentRecord_recordedById_fkey, which the init migration already creates
-- (duplicate -> errno 121 on fresh AND existing databases). Removed here;
-- the DB state matches this file.
