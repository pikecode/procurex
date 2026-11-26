ALTER TABLE "SupplierOrder"
 ADD COLUMN "prepaymentRuleSnapshot" VARCHAR(40),
 ADD COLUMN "supplierConfirmedAt" TIMESTAMPTZ(6),
 ADD COLUMN "supplierConfirmedBy" UUID,
 ADD COLUMN "confirmedFreight" DECIMAL(20,2),
 ADD COLUMN "confirmedPaymentAmount" DECIMAL(20,2),
 ADD COLUMN "paymentClaimedBy" UUID,
 ADD COLUMN "paymentClaimedAt" TIMESTAMPTZ(6),
 ADD COLUMN "prepaymentRegisteredAt" TIMESTAMPTZ(6),
 ADD COLUMN "prepaymentPaymentId" UUID;
CREATE UNIQUE INDEX "SupplierOrder_prepaymentPaymentId_key" ON "SupplierOrder"("prepaymentPaymentId");
ALTER TABLE "SupplierOrder" ADD CONSTRAINT "SupplierOrder_prepaymentPaymentId_fkey" FOREIGN KEY ("prepaymentPaymentId") REFERENCES "PaymentRecord"("id") ON DELETE RESTRICT;
ALTER TABLE "SupplierOrder" ADD CONSTRAINT "SupplierOrder_prepayment_snapshot_check" CHECK (
 ("confirmedFreight" IS NULL OR "confirmedFreight" >= 0) AND
 ("confirmedPaymentAmount" IS NULL OR "confirmedPaymentAmount" >= 0) AND
 (("prepaymentRegisteredAt" IS NULL) = ("prepaymentPaymentId" IS NULL))
);
