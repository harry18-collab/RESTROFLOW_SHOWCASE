-- Manual Zomato/Swiggy order entry. Additive only: a nullable column and a unique index
-- (NULLs never conflict, so existing orders are unaffected).

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "externalOrderId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Order_restaurantId_source_externalOrderId_key" ON "Order"("restaurantId", "source", "externalOrderId");
