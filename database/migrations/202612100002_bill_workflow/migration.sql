ALTER TABLE "PeriodicStatement" ADD COLUMN "workflowVersion" INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN "paymentRecordId" UUID REFERENCES "PaymentRecord"("id") ON DELETE RESTRICT;
CREATE UNIQUE INDEX "PeriodicStatement_paymentRecordId_key" ON "PeriodicStatement"("paymentRecordId");
ALTER TABLE "PeriodicStatement" DROP CONSTRAINT "PeriodicStatement_stage_check";
ALTER TABLE "PeriodicStatement" ADD CONSTRAINT "PeriodicStatement_stage_check" CHECK (
 ("workflowVersion" = 1 AND "stage" IN ('PURCHASE','CHEF','COMPANY_FINANCE','STORE_FINANCE','DIRECTOR','APPROVED','RETURNED')) OR
 ("workflowVersion" = 2 AND "stage" IN ('SETTLEMENT_PENDING','MANAGER_REVIEW','SUPPLIER_CONFIRM','PAYMENT_REQUEST','FINANCE_REVIEW','PAYMENT_READY','PAID')));
CREATE OR REPLACE FUNCTION protect_periodic_statement_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."workflowVersion", NEW."statementNo", NEW."sourceKey", NEW."batch", NEW."kind", NEW."storeId", NEW."supplierId", NEW."storeName", NEW."supplierName", NEW."cycle", NEW."periodStart", NEW."periodEndExclusive", NEW."goodsAmount", NEW."freightAmount", NEW."adjustmentAmount", NEW."totalAmount", NEW."content", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."workflowVersion", OLD."statementNo", OLD."sourceKey", OLD."batch", OLD."kind", OLD."storeId", OLD."supplierId", OLD."storeName", OLD."supplierName", OLD."cycle", OLD."periodStart", OLD."periodEndExclusive", OLD."goodsAmount", OLD."freightAmount", OLD."adjustmentAmount", OLD."totalAmount", OLD."content", OLD."createdAt") THEN
    RAISE EXCEPTION 'Periodic statement snapshot is immutable; create a supplementary document';
  END IF;
  RETURN NEW;
END;
$$;
