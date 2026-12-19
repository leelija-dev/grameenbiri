-- Purchase return: goods sent back to the supplier (Raw Material → Purchase tab).
ALTER TABLE `StockMovement` MODIFY `kind` ENUM('opening', 'purchase', 'mix_in', 'mix_out', 'to_agent', 'from_agent', 'biri_received', 'to_packaging', 'from_packaging', 'adjustment', 'return', 'purchase_return') NOT NULL;
