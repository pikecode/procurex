CREATE TABLE "PriceManagementBatch" (
 "id" UUID NOT NULL, "actorUserId" UUID NOT NULL,
 "status" VARCHAR(20) NOT NULL DEFAULT 'PREVIEW',
 "input" JSONB NOT NULL, "snapshot" JSONB NOT NULL, "preview" JSONB NOT NULL, "result" JSONB,
 "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMPTZ(6) NOT NULL, "publishedAt" TIMESTAMPTZ(6),
 CONSTRAINT "PriceManagementBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PriceManagementBatch_actorUserId_createdAt_idx" ON "PriceManagementBatch"("actorUserId", "createdAt");
ALTER TABLE "PriceChangeRunOrder" ADD COLUMN "skipReason" VARCHAR(160);
