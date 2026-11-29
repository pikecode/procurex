ALTER TABLE "OrderItem" ADD COLUMN "freeOverdeliveryQuantity" DECIMAL(20,6) NOT NULL DEFAULT 0;
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_freeOverdeliveryQuantity_check" CHECK ("freeOverdeliveryQuantity" >= 0 AND "freeOverdeliveryQuantity" < 1);
