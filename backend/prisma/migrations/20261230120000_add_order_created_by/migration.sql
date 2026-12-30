-- Who entered a staff order (POS, phone, Zomato/Swiggy). Additive: one nullable column,
-- an index and a foreign key. Existing staff orders are filled in from their first
-- status-history entry ("Created via POS"), only where that user still exists.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "createdById" TEXT;

-- Backfill
UPDATE "Order" o
SET "createdById" = h."changedBy"
FROM "OrderStatusHistory" h
WHERE h."orderId" = o."id"
  AND h."reason" = 'Created via POS'
  AND o."source" <> 'QR'
  AND o."createdById" IS NULL
  AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = h."changedBy");

-- CreateIndex
CREATE INDEX "Order_restaurantId_source_createdAt_idx" ON "Order"("restaurantId", "source", "createdAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
