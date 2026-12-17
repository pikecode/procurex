ALTER TABLE "PurchaseRequest" ADD COLUMN "reviewRequired" boolean NOT NULL DEFAULT false;
ALTER TABLE "SupplierOrder"
  ADD COLUMN "receiptReviewState" varchar(15),
  ADD COLUMN "receiptReviewNote" varchar(500),
  ADD CONSTRAINT "SupplierOrder_valid_receipt_review" CHECK ("receiptReviewState" IN ('REQUIRED','PENDING','RETURNED','APPROVED') AND ("status" <> 'COMPLETED' OR "receiptReviewState" = 'APPROVED'));
