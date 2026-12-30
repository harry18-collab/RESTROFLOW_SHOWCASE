-- AlterTable: Add payloadHash to OrderSubmissionToken for idempotency validation
-- Uses empty string default for migration, then makes column required
-- Legacy tokens with empty payloadHash will be explicitly rejected by application logic

ALTER TABLE "OrderSubmissionToken" ADD COLUMN "payloadHash" TEXT NOT NULL DEFAULT '';
