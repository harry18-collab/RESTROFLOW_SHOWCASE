-- Recruiter demo restaurant flag and owner "pause restaurant".

-- AlterTable
ALTER TABLE "Restaurant" ADD COLUMN "isDemo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "pausedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Restaurant_isDemo_idx" ON "Restaurant"("isDemo");
