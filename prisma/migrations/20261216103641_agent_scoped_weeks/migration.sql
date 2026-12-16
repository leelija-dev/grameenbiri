-- DropForeignKey
ALTER TABLE `WeeklyRecord` DROP FOREIGN KEY `WeeklyRecord_registerBookId_fkey`;

-- AlterTable
ALTER TABLE `WeeklyRecord` MODIFY `registerBookId` VARCHAR(191) NULL;

-- AddForeignKey
ALTER TABLE `WeeklyRecord` ADD CONSTRAINT `WeeklyRecord_registerBookId_fkey` FOREIGN KEY (`registerBookId`) REFERENCES `RegisterBook`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
