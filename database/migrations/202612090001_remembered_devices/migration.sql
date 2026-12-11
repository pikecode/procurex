CREATE TABLE "RememberedDevice" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "passwordFingerprint" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "revokedAt" TIMESTAMPTZ(6),
  "lastUsedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RememberedDevice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RememberedDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RememberedDevice_tokenHash_key" ON "RememberedDevice"("tokenHash");
CREATE INDEX "RememberedDevice_userId_revokedAt_idx" ON "RememberedDevice"("userId", "revokedAt");
CREATE INDEX "RememberedDevice_expiresAt_idx" ON "RememberedDevice"("expiresAt");
ALTER TABLE "UserSession" ADD COLUMN "rememberedDeviceId" UUID;
ALTER TABLE "UserSession" ADD CONSTRAINT "UserSession_rememberedDeviceId_fkey" FOREIGN KEY ("rememberedDeviceId") REFERENCES "RememberedDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "UserSession_rememberedDeviceId_idx" ON "UserSession"("rememberedDeviceId");
