-- Deferred plan/interval/seat downgrades take effect at the end of the current billing period
ALTER TABLE "TenantSubscription"
  ADD COLUMN IF NOT EXISTS "scheduledPlanCode" TEXT,
  ADD COLUMN IF NOT EXISTS "scheduledBillingInterval" TEXT,
  ADD COLUMN IF NOT EXISTS "scheduledExtraSeats" INTEGER,
  ADD COLUMN IF NOT EXISTS "scheduledChangeEffectiveAt" TIMESTAMP(3);
