-- CreateEnum
CREATE TYPE "OrderAcceptanceMode" AS ENUM ('MANUAL_ACCEPT', 'AUTO_ACCEPT');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "acceptanceMode" "OrderAcceptanceMode";

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN     "orderAcceptanceMode" "OrderAcceptanceMode" NOT NULL DEFAULT 'MANUAL_ACCEPT';
