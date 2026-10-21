CREATE TABLE "UserScopeStoreGroup" (
  "scopeId" UUID NOT NULL,
  "groupId" UUID NOT NULL,
  CONSTRAINT "UserScopeStoreGroup_pkey" PRIMARY KEY ("scopeId", "groupId"),
  CONSTRAINT "UserScopeStoreGroup_scopeId_fkey" FOREIGN KEY ("scopeId") REFERENCES "UserScope"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "UserScopeStoreGroup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "StoreGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "UserScopeStoreGroup_groupId_idx" ON "UserScopeStoreGroup"("groupId");

INSERT INTO "Role" ("id", "code", "name", "description", "updatedAt")
VALUES (gen_random_uuid(), 'REGION_CHEF', '区域厨政经理', '在授权门店范围内切换门店订货及收货', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
