ALTER TABLE "ReceiptItem" ADD COLUMN "hasException" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "MasterDataChangeRequest" (
 "id" UUID NOT NULL, "kind" VARCHAR(32) NOT NULL, "targetId" UUID NOT NULL,
 "applicantId" UUID NOT NULL, "applicantName" VARCHAR(120) NOT NULL, "targetName" VARCHAR(200) NOT NULL,
 "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING', "before" JSONB NOT NULL, "proposed" JSONB NOT NULL,
 "reviewerId" UUID, "reviewerName" VARCHAR(120), "reason" VARCHAR(500),
 "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "reviewedAt" TIMESTAMPTZ(6),
 CONSTRAINT "MasterDataChangeRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MasterDataChangeRequest_status_createdAt_idx" ON "MasterDataChangeRequest"("status", "createdAt");
CREATE INDEX "MasterDataChangeRequest_applicantId_createdAt_idx" ON "MasterDataChangeRequest"("applicantId", "createdAt");
-- At most one pending proposal per subject and kind; duplicate requests return the existing request.
CREATE UNIQUE INDEX "MasterDataChangeRequest_pending_subject_key" ON "MasterDataChangeRequest"("kind", "targetId") WHERE "status" = 'PENDING';
CREATE TABLE "TemplateConfigurationNotice" (
 "id" UUID NOT NULL, "templateId" UUID NOT NULL, "productId" UUID NOT NULL,
 "productName" VARCHAR(200) NOT NULL, "reason" VARCHAR(200) NOT NULL,
 "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "TemplateConfigurationNotice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TemplateConfigurationNotice_templateId_productId_key" ON "TemplateConfigurationNotice"("templateId", "productId");
ALTER TABLE "SupplierOrder" ADD COLUMN "destinationSnapshot" JSONB;
-- Existing orders retain their currently recorded destination; unknown historical addresses are not invented.
UPDATE "SupplierOrder" o SET "destinationSnapshot" = jsonb_build_object('name',s."name",'address',COALESCE(s."receiptAddress",s."address"),'contactName',COALESCE(s."receiptContactName",s."contactName"),'contactPhone',COALESCE(s."receiptContactPhone",s."contactPhone")) FROM "Store" s WHERE s."id"=o."storeId";
