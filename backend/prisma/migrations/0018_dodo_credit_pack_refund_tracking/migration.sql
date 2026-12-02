-- Track per-pack top-up credit remaining/used counts, payment_id, and refund status for Dodo Payments
ALTER TABLE "AiCreditPurchase"
  ADD COLUMN IF NOT EXISTS "creditsRemaining" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "creditsUsed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "packCode" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentId" TEXT,
  ADD COLUMN IF NOT EXISTS "refundStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "refundedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "AiCreditPurchase_tenantId_creditsRemaining_idx"
  ON "AiCreditPurchase"("tenantId", "creditsRemaining");

CREATE INDEX IF NOT EXISTS "AiCreditPurchase_paymentId_idx"
  ON "AiCreditPurchase"("paymentId");

-- Safely backfill paymentId from existing referenceId values (`provider:paymentId`)
UPDATE "AiCreditPurchase"
SET "paymentId" = SPLIT_PART("referenceId", ':', 2)
WHERE "paymentId" IS NULL
  AND "referenceId" IS NOT NULL
  AND POSITION(':' IN "referenceId") > 0;
