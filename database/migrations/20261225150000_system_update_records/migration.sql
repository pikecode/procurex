-- CreateTable
CREATE TABLE "system_update_records" (
    "id" UUID NOT NULL,
    "date" VARCHAR(10) NOT NULL,
    "version" VARCHAR(120) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "category" VARCHAR(32) NOT NULL,
    "scopes" JSONB NOT NULL,
    "summary" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "releaseStatus" VARCHAR(200) NOT NULL,
    "confirmedEffort" VARCHAR(120),
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "system_update_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "system_update_records_date_createdAt_idx" ON "system_update_records"("date", "createdAt");
