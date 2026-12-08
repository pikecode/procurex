ALTER TABLE "AdjustmentDocument" DROP CONSTRAINT "AdjustmentDocument_shipment_kind_check";
ALTER TABLE "AdjustmentDocument" ADD CONSTRAINT "AdjustmentDocument_shipment_kind_check" CHECK (
  ("sourceShipmentId" IS NULL AND "shipmentAdjustmentKind" IS NULL) OR
  ("sourceShipmentId" IS NOT NULL AND "shipmentAdjustmentKind" IS NOT NULL AND "shipmentAdjustmentKind" IN ('REDUCTION', 'FREIGHT', 'RECEIPT_SETTLEMENT'))
);
