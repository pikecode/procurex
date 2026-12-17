ALTER TABLE "SupplierOrder" ADD COLUMN "mergedIntoId" uuid REFERENCES "SupplierOrder"("id") ON DELETE RESTRICT;
ALTER TABLE "PurchaseRequest" ADD COLUMN "mergedRequestId" uuid REFERENCES "PurchaseRequest"("id") ON DELETE RESTRICT;
CREATE INDEX "SupplierOrder_mergedIntoId_idx" ON "SupplierOrder"("mergedIntoId");
CREATE INDEX "PurchaseRequest_mergedRequestId_idx" ON "PurchaseRequest"("mergedRequestId");
