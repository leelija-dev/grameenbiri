-- AlterTable
ALTER TABLE `User` ADD COLUMN `failedLoginCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `lockedUntil` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `AuditLog_ip_createdAt_idx` ON `AuditLog`(`ip`, `createdAt`);
