ALTER TABLE "PurchaseRequest" ADD COLUMN "returnedToStore" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SupplierOrder" ADD COLUMN "withdrawnAt" TIMESTAMPTZ(6), ADD COLUMN "withdrawnReason" VARCHAR(300);
UPDATE "PurchaseRequest" r SET "returnedToStore" = true
WHERE r.status = 'CANCELED' AND r."rejectedAt" IS NOT NULL AND r."rejectedReason" IS NOT NULL
AND NOT EXISTS (SELECT 1 FROM "SupplierOrder" o WHERE o."requestId" = r.id);
