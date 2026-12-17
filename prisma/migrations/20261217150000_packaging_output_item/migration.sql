-- AlterTable
ALTER TABLE `AppSetting` ADD COLUMN `packagingOutputItemId` VARCHAR(64) NULL;

-- AddForeignKey
ALTER TABLE `AppSetting` ADD CONSTRAINT `AppSetting_packagingOutputItemId_fkey` FOREIGN KEY (`packagingOutputItemId`) REFERENCES `StockItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
