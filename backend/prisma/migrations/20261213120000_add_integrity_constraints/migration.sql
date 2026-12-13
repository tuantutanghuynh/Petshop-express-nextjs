-- Constraints the code already respects, now guaranteed by the database (audit T-9, ADR-033).
--   Category.parentId  → must be an existing category; a parent with children cannot be deleted.
--   RefreshToken       → must belong to an existing user (deleted with the account); one row per hash.
--   Order              → index for the admin list: WHERE "brandSlug" = ? ORDER BY "createdAt" DESC, id DESC.
--
-- No data is changed. It stops with an error, changing nothing, if an orphan or duplicate row exists;
-- look for them first:
--   SELECT id FROM "Category" c WHERE "parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Category" p WHERE p.id = c."parentId");
--   SELECT id FROM "RefreshToken" t WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id = t."userId");
--   SELECT "tokenHash" FROM "RefreshToken" GROUP BY 1 HAVING count(*) > 1;
--
-- ROLLBACK:
--   ALTER TABLE "Category" DROP CONSTRAINT "Category_parentId_fkey";
--   ALTER TABLE "RefreshToken" DROP CONSTRAINT "RefreshToken_userId_fkey";
--   DROP INDEX "RefreshToken_tokenHash_key";
--   CREATE INDEX "RefreshToken_tokenHash_idx" ON "RefreshToken"("tokenHash");
--   DROP INDEX "Order_brandSlug_createdAt_id_idx";

-- DropIndex
DROP INDEX "RefreshToken_tokenHash_idx";

-- CreateIndex
CREATE INDEX "Order_brandSlug_createdAt_id_idx" ON "Order"("brandSlug", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
