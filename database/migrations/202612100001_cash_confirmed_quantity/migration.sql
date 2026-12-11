ALTER TABLE "OrderItem" ADD COLUMN "confirmedQuantity" DECIMAL(20,6);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_confirmedQuantity_check" CHECK ("confirmedQuantity" IS NULL OR ("confirmedQuantity" >= 0 AND "confirmedQuantity" < "quantity" + 1));
