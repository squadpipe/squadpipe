-- Offline / custom contract bookkeeping fields on TenantSubscription for Platform Admin Console
ALTER TABLE "TenantSubscription"
  ADD COLUMN IF NOT EXISTS "customInvoiceReference" TEXT,
  ADD COLUMN IF NOT EXISTS "customContractNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "customDealAmountDisplay" TEXT,
  ADD COLUMN IF NOT EXISTS "customUpdatedAt" TIMESTAMP(3);
