-- AlterTable
ALTER TABLE `PaymentRecord` ADD COLUMN `payee` VARCHAR(191) NULL,
    MODIFY `partyType` ENUM('agent', 'staff') NULL,
    MODIFY `partyId` VARCHAR(64) NULL,
    MODIFY `kind` ENUM('advance', 'payment', 'due', 'a_c_pay', 'misc') NOT NULL;

-- AlterTable
ALTER TABLE `StockMovement` ADD COLUMN `lineAmount` DECIMAL(18, 2) NULL;
