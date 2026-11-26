-- AlterTable
ALTER TABLE "FileObject" ADD COLUMN     "statementConfirmationId" UUID;

-- CreateTable
CREATE TABLE "PeriodicStatement" (
    "id" UUID NOT NULL,
    "statementNo" VARCHAR(80) NOT NULL,
    "sourceKey" VARCHAR(250) NOT NULL,
    "batch" INTEGER NOT NULL DEFAULT 1,
    "kind" VARCHAR(20) NOT NULL,
    "storeId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "storeName" VARCHAR(160) NOT NULL,
    "supplierName" VARCHAR(160) NOT NULL,
    "cycle" VARCHAR(20) NOT NULL,
    "periodStart" VARCHAR(10) NOT NULL,
    "periodEndExclusive" VARCHAR(10) NOT NULL,
    "stage" VARCHAR(30) NOT NULL DEFAULT 'PURCHASE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "goodsAmount" DECIMAL(20,2) NOT NULL,
    "freightAmount" DECIMAL(20,2) NOT NULL,
    "adjustmentAmount" DECIMAL(20,2) NOT NULL,
    "totalAmount" DECIMAL(20,2) NOT NULL,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMPTZ(6),

    CONSTRAINT "PeriodicStatement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodicStatementLine" (
    "id" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "settlementItemId" VARCHAR(500) NOT NULL,
    "supplierOrderId" UUID NOT NULL,

    CONSTRAINT "PeriodicStatementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StatementConfirmation" (
    "id" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "actorName" VARCHAR(120) NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "fromStage" VARCHAR(30) NOT NULL,
    "toStage" VARCHAR(30) NOT NULL,
    "note" VARCHAR(500) NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StatementConfirmation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PeriodicStatement_statementNo_key" ON "PeriodicStatement"("statementNo");

-- CreateIndex
CREATE INDEX "PeriodicStatement_storeId_stage_periodStart_idx" ON "PeriodicStatement"("storeId", "stage", "periodStart");

-- CreateIndex
CREATE INDEX "PeriodicStatement_supplierId_periodStart_idx" ON "PeriodicStatement"("supplierId", "periodStart");

-- CreateIndex
CREATE INDEX "PeriodicStatement_stage_createdAt_idx" ON "PeriodicStatement"("stage", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodicStatement_sourceKey_batch_key" ON "PeriodicStatement"("sourceKey", "batch");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodicStatementLine_settlementItemId_key" ON "PeriodicStatementLine"("settlementItemId");

-- CreateIndex
CREATE INDEX "PeriodicStatementLine_supplierOrderId_idx" ON "PeriodicStatementLine"("supplierOrderId");

-- CreateIndex
CREATE INDEX "StatementConfirmation_statementId_createdAt_idx" ON "StatementConfirmation"("statementId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "StatementConfirmation_statementId_actorUserId_requestKey_key" ON "StatementConfirmation"("statementId", "actorUserId", "requestKey");

-- AddForeignKey
ALTER TABLE "FileObject" ADD CONSTRAINT "FileObject_statementConfirmationId_fkey" FOREIGN KEY ("statementConfirmationId") REFERENCES "StatementConfirmation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeriodicStatementLine" ADD CONSTRAINT "PeriodicStatementLine_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "PeriodicStatement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementConfirmation" ADD CONSTRAINT "StatementConfirmation_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "PeriodicStatement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StatementConfirmation" ADD CONSTRAINT "StatementConfirmation_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


INSERT INTO "Role" ("id", "code", "name", "description", "updatedAt")
VALUES (gen_random_uuid(), 'GENERAL_MANAGER', '总经理', '全范围报表查看和账期结算最终确认，不包含维护或付款权限', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
