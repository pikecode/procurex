ALTER TABLE "SupplierOrder" DROP CONSTRAINT "SupplierOrder_deliveryState_check";
ALTER TABLE "SupplierOrder" ADD CONSTRAINT "SupplierOrder_deliveryState_check" CHECK ("deliveryState" IS NULL OR "deliveryState" IN ('IN_PROGRESS','FINISHED','DISPUTED','REPLENISHING','DECLINED','COMPLETED','NO_SUPPLY'));
ALTER TABLE "SupplierOrder" ADD CONSTRAINT "SupplierOrder_noSupply_closed_check" CHECK ("deliveryState" IS DISTINCT FROM 'NO_SUPPLY' OR (status = 'CANCELED' AND "fulfillmentStatus" = 'CANCELED' AND "firstShippedAt" IS NULL));
