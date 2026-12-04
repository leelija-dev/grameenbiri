/*
  Warnings:

  - Added the required column `actualBiri` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.
  - Added the required column `carryInShortfall` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.
  - Added the required column `carryOutShortfall` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.
  - Added the required column `excessBiri` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.
  - Added the required column `expectedBiri` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.
  - Added the required column `scrapBiri` to the `AgentSettlement` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE `AgentSettlement` ADD COLUMN `actualBiri` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `carryInShortfall` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `carryOutShortfall` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `excessBiri` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `expectedBiri` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `scrapBiri` DECIMAL(18, 3) NOT NULL,
    ADD COLUMN `snapshot` JSON NULL;
