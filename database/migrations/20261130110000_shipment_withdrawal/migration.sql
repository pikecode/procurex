ALTER TABLE "Shipment" ADD COLUMN "withdrawnAt" TIMESTAMPTZ(6), ADD COLUMN "withdrawalNote" VARCHAR(500), ADD COLUMN "withdrawalSnapshot" JSONB;
