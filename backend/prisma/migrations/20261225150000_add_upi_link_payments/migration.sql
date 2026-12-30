-- UPI link payments (no gateway). Additive only: nullable columns and one foreign key.

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "upiClaimedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "recordedById" TEXT;

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "upiId" TEXT,
ADD COLUMN     "upiPayeeName" TEXT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
