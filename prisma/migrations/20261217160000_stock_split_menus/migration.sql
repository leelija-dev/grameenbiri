-- Stock split (client request 2026-12-17): the generic Movements page is
-- replaced by three contextual menus, each owning its own movements.
--
--  1. Raw Material   : purchase receipts (IN), mixing/corrections
--  2. Agent Biri     : biri_received (IN) + assignment to packaging agent
--                      (to_packaging OUT)
--  3. Packaged Product: batch receipt from the packaging agent
--                      (from_packaging IN)
--
-- PackagingEntry stops posting movements entirely - its source lines only
-- existed to drive the two movements now owned by menus 2 and 3.

-- AlterTable
ALTER TABLE `StockMovement` MODIFY `kind` ENUM('opening', 'purchase', 'mix_in', 'mix_out', 'to_agent', 'from_agent', 'biri_received', 'to_packaging', 'from_packaging', 'adjustment', 'return') NOT NULL;

-- CreateTable
CREATE TABLE `PackagingAgent` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `phone` VARCHAR(32) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `PackagingAgent_code_key`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PurchaseReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `supplier` VARCHAR(191) NULL,
    `receiptDate` DATE NOT NULL,
    `note` VARCHAR(511) NULL,
    `imageBytes` LONGBLOB NULL,
    `imageMime` VARCHAR(63) NULL,
    `totalAmount` DECIMAL(18, 2) NULL,
    `enteredById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PurchaseReceipt_receiptDate_idx`(`receiptDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BiriAssignment` (
    `id` VARCHAR(191) NOT NULL,
    `packagingAgentId` VARCHAR(191) NOT NULL,
    `stockItemId` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `status` ENUM('open', 'completed') NOT NULL DEFAULT 'open',
    `movementId` VARCHAR(191) NULL,
    `receivedMovementId` VARCHAR(191) NULL,
    `assignedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completedAt` DATETIME(3) NULL,
    `note` VARCHAR(511) NULL,
    `enteredById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `BiriAssignment_movementId_key`(`movementId`),
    INDEX `BiriAssignment_packagingAgentId_assignedAt_idx`(`packagingAgentId`, `assignedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `PackagingBatchReceipt` (
    `id` VARCHAR(191) NOT NULL,
    `entryDate` DATE NOT NULL,
    `batchNo` VARCHAR(64) NULL,
    `packagingAgentId` VARCHAR(191) NULL,
    `assignmentId` VARCHAR(191) NULL,
    `stockItemId` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NOT NULL,
    `quantity` DECIMAL(18, 3) NOT NULL,
    `note` VARCHAR(511) NULL,
    `enteredById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PackagingBatchReceipt_entryDate_idx`(`entryDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `PurchaseReceipt` ADD CONSTRAINT `PurchaseReceipt_enteredById_fkey` FOREIGN KEY (`enteredById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BiriAssignment` ADD CONSTRAINT `BiriAssignment_packagingAgentId_fkey` FOREIGN KEY (`packagingAgentId`) REFERENCES `PackagingAgent`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BiriAssignment` ADD CONSTRAINT `BiriAssignment_stockItemId_fkey` FOREIGN KEY (`stockItemId`) REFERENCES `StockItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BiriAssignment` ADD CONSTRAINT `BiriAssignment_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BiriAssignment` ADD CONSTRAINT `BiriAssignment_enteredById_fkey` FOREIGN KEY (`enteredById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PackagingBatchReceipt` ADD CONSTRAINT `PackagingBatchReceipt_packagingAgentId_fkey` FOREIGN KEY (`packagingAgentId`) REFERENCES `PackagingAgent`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PackagingBatchReceipt` ADD CONSTRAINT `PackagingBatchReceipt_assignmentId_fkey` FOREIGN KEY (`assignmentId`) REFERENCES `BiriAssignment`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PackagingBatchReceipt` ADD CONSTRAINT `PackagingBatchReceipt_stockItemId_fkey` FOREIGN KEY (`stockItemId`) REFERENCES `StockItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PackagingBatchReceipt` ADD CONSTRAINT `PackagingBatchReceipt_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PackagingBatchReceipt` ADD CONSTRAINT `PackagingBatchReceipt_enteredById_fkey` FOREIGN KEY (`enteredById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
