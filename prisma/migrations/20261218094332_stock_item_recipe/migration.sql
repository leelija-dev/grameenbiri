-- AlterTable
ALTER TABLE `StockItem` ADD COLUMN `recipeId` VARCHAR(191) NULL;

-- AddForeignKey
ALTER TABLE `StockItem` ADD CONSTRAINT `StockItem_recipeId_fkey` FOREIGN KEY (`recipeId`) REFERENCES `Recipe`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: an existing blend item that is some recipe's output already has
-- its recipe - point recipeId at the recipe that produces it (active beats
-- draft beats archived, then newest first, so the choice is deterministic).
-- Blend items with no producing recipe stay NULL and must pick one the next
-- time they are edited.
UPDATE `StockItem` si
JOIN `Recipe` r ON r.`outputStockItemId` = si.`id` AND r.`deletedAt` IS NULL
SET si.`recipeId` = (
  SELECT r2.`id`
  FROM `Recipe` r2
  WHERE r2.`outputStockItemId` = si.`id` AND r2.`deletedAt` IS NULL
  ORDER BY FIELD(r2.`status`, 'active', 'draft', 'archived'), r2.`updatedAt` DESC, r2.`id`
  LIMIT 1
)
WHERE si.`kind` = 'blend' AND si.`deletedAt` IS NULL AND si.`recipeId` IS NULL;
