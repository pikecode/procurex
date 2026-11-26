ALTER TABLE "PeriodicStatement"
  ADD CONSTRAINT "PeriodicStatement_kind_check" CHECK ("kind" IN ('DIRECT', 'STORE')),
  ADD CONSTRAINT "PeriodicStatement_stage_check" CHECK ("stage" IN ('PURCHASE', 'CHEF', 'COMPANY_FINANCE', 'STORE_FINANCE', 'DIRECTOR', 'APPROVED', 'RETURNED')),
  ADD CONSTRAINT "PeriodicStatement_cycle_check" CHECK ("cycle" IN ('WEEKLY', 'HALF_MONTHLY', 'MONTHLY')),
  ADD CONSTRAINT "PeriodicStatement_amount_check" CHECK ("totalAmount" = "goodsAmount" + "freightAmount" + "adjustmentAmount"),
  ADD CONSTRAINT "PeriodicStatement_version_check" CHECK ("batch" > 0 AND "version" > 0);

CREATE FUNCTION protect_periodic_statement_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW."statementNo", NEW."sourceKey", NEW."batch", NEW."kind", NEW."storeId", NEW."supplierId", NEW."storeName", NEW."supplierName", NEW."cycle", NEW."periodStart", NEW."periodEndExclusive", NEW."goodsAmount", NEW."freightAmount", NEW."adjustmentAmount", NEW."totalAmount", NEW."content", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."statementNo", OLD."sourceKey", OLD."batch", OLD."kind", OLD."storeId", OLD."supplierId", OLD."storeName", OLD."supplierName", OLD."cycle", OLD."periodStart", OLD."periodEndExclusive", OLD."goodsAmount", OLD."freightAmount", OLD."adjustmentAmount", OLD."totalAmount", OLD."content", OLD."createdAt") THEN
    RAISE EXCEPTION 'Periodic statement snapshot is immutable; create a supplementary document';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PeriodicStatement_snapshot_immutable" BEFORE UPDATE ON "PeriodicStatement"
FOR EACH ROW EXECUTE FUNCTION protect_periodic_statement_snapshot();
