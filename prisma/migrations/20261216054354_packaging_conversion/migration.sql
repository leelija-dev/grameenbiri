-- AlterTable
ALTER TABLE `AppSetting` ADD COLUMN `binduBiriPerPacket` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `binduItemId` VARCHAR(64) NULL,
    ADD COLUMN `filterBiriPerPacket` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `filterItemId` VARCHAR(64) NULL,
    ADD COLUMN `gramBiriPerPacket` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `gramItemId` VARCHAR(64) NULL,
    ADD COLUMN `otherBiriPerPacket` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `otherItemId` VARCHAR(64) NULL,
    MODIFY `currency` VARCHAR(8) NOT NULL DEFAULT 'INR';

-- AlterTable
ALTER TABLE `PackagingEntry` ADD COLUMN `rateBindu` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `rateFilter` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `rateGram` DECIMAL(18, 3) NOT NULL DEFAULT 0,
    ADD COLUMN `rateOther` DECIMAL(18, 3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `StockMovement` MODIFY `kind` ENUM('opening', 'purchase', 'mix_in', 'mix_out', 'to_agent', 'from_agent', 'to_packaging', 'from_packaging', 'adjustment', 'return') NOT NULL;

-- AddForeignKey
ALTER TABLE `AppSetting` ADD CONSTRAINT `AppSetting_binduItemId_fkey` FOREIGN KEY (`binduItemId`) REFERENCES `StockItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AppSetting` ADD CONSTRAINT `AppSetting_gramItemId_fkey` FOREIGN KEY (`gramItemId`) REFERENCES `StockItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AppSetting` ADD CONSTRAINT `AppSetting_filterItemId_fkey` FOREIGN KEY (`filterItemId`) REFERENCES `StockItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AppSetting` ADD CONSTRAINT `AppSetting_otherItemId_fkey` FOREIGN KEY (`otherItemId`) REFERENCES `StockItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Data fix: the default above only affects new rows, and the singleton row
-- still carried the reference project's currency. Nothing reads this column
-- today, but the value and the default should agree (West Bengal -> INR).
UPDATE `AppSetting` SET `currency` = 'INR' WHERE `currency` = 'BDT';
