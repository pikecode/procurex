-- Existing receipts retain their original exception/settlement semantics.
ALTER TABLE "OrderItem" ADD COLUMN "normalLossQuantity" DECIMAL(20,6) NOT NULL DEFAULT 0;
ALTER TABLE "Receipt" ADD COLUMN "normalLossOrder" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ReceiptItem" ADD COLUMN "normalLossQuantity" DECIMAL(20,6) NOT NULL DEFAULT 0;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_normalLoss_nonnegative" CHECK ("normalLossQuantity" >= 0);
ALTER TABLE "ReceiptItem" ADD CONSTRAINT "ReceiptItem_normalLoss_nonnegative" CHECK ("normalLossQuantity" >= 0);
