ALTER TYPE "DifferenceDisposalDirection" ADD VALUE 'SUPPLIER_TO_STORE';
ALTER TABLE "Overpayment" ADD COLUMN "sourceSupplierOrderId" UUID;
CREATE UNIQUE INDEX "Overpayment_paymentId_sourceSupplierOrderId_key" ON "Overpayment"("paymentId","sourceSupplierOrderId");
ALTER TABLE "Overpayment" ADD CONSTRAINT "Overpayment_sourceSupplierOrderId_fkey" FOREIGN KEY ("sourceSupplierOrderId") REFERENCES "SupplierOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
