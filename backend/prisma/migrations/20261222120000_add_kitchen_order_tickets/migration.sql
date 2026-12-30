-- KOT (Kitchen Order Ticket) system. Additive only: one nullable column and two new tables.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "tokenNumber" INTEGER;

-- CreateTable
CREATE TABLE "BranchDailyCounter" (
    "branchId" TEXT NOT NULL,
    "businessDate" TEXT NOT NULL,
    "lastToken" INTEGER NOT NULL DEFAULT 0,
    "lastKot" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BranchDailyCounter_pkey" PRIMARY KEY ("branchId","businessDate")
);

-- CreateTable
CREATE TABLE "KitchenOrderTicket" (
    "id" TEXT NOT NULL,
    "restaurantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kotNumber" INTEGER NOT NULL,
    "businessDate" TEXT NOT NULL,
    "printedAt" TIMESTAMP(3),
    "printCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KitchenOrderTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KitchenOrderTicket_orderId_key" ON "KitchenOrderTicket"("orderId");

-- CreateIndex
CREATE INDEX "KitchenOrderTicket_branchId_printedAt_idx" ON "KitchenOrderTicket"("branchId", "printedAt");

-- CreateIndex
CREATE INDEX "KitchenOrderTicket_restaurantId_idx" ON "KitchenOrderTicket"("restaurantId");

-- CreateIndex
CREATE UNIQUE INDEX "KitchenOrderTicket_branchId_businessDate_kotNumber_key" ON "KitchenOrderTicket"("branchId", "businessDate", "kotNumber");

-- AddForeignKey
ALTER TABLE "BranchDailyCounter" ADD CONSTRAINT "BranchDailyCounter_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitchenOrderTicket" ADD CONSTRAINT "KitchenOrderTicket_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KitchenOrderTicket" ADD CONSTRAINT "KitchenOrderTicket_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
