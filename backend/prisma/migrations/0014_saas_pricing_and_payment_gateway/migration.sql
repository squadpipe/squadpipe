-- Phase 1: US SaaS Pricing Tiers, 14-Day Trial Caps, Feature Gates, and Payment Gateway Billing Models

ALTER TABLE "SubscriptionPlan"
  ADD COLUMN IF NOT EXISTS "priceMonthlyCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "priceAnnualCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "includedUsers" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxUsers" INTEGER,
  ADD COLUMN IF NOT EXISTS "extraUserMonthlyCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "maxCandidates" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxCvFiles" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxStorageMb" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxActiveRequirements" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxPublicIntakeLinks" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxAutomationRules" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxCustomFields" INTEGER,
  ADD COLUMN IF NOT EXISTS "auditLogRetentionDays" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiCreditsOneTime" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "bulkUploadEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "csvImportEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "customFormsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "rateMaskingEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "roleBasedRateClearance" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "complianceExportsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "topUpsEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "TenantSubscription"
  ADD COLUMN IF NOT EXISTS "customMaxUsers" INTEGER,
  ADD COLUMN IF NOT EXISTS "customMaxCandidates" INTEGER,
  ADD COLUMN IF NOT EXISTS "customMaxStorageMb" INTEGER,
  ADD COLUMN IF NOT EXISTS "customComplianceExports" BOOLEAN,
  ADD COLUMN IF NOT EXISTS "companyDomain" TEXT,
  ADD COLUMN IF NOT EXISTS "trialStartedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "trialEndsAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "trialReadOnlyEndsAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "trialWarningStage" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "purchasedExtraSeats" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "billingProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "billingEnvironment" TEXT,
  ADD COLUMN IF NOT EXISTS "billingCustomerId" TEXT,
  ADD COLUMN IF NOT EXISTS "billingSubscriptionId" TEXT,
  ADD COLUMN IF NOT EXISTS "billingStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "billingInterval" TEXT,
  ADD COLUMN IF NOT EXISTS "billingCurrentPeriodEnd" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "billingCancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "TenantSubscription_companyDomain_idx"
  ON "TenantSubscription"("companyDomain");

CREATE INDEX IF NOT EXISTS "TenantSubscription_billingCustomerId_idx"
  ON "TenantSubscription"("billingCustomerId");

CREATE INDEX IF NOT EXISTS "TenantSubscription_billingSubscriptionId_idx"
  ON "TenantSubscription"("billingSubscriptionId");

CREATE TABLE IF NOT EXISTS "PaymentWebhookEvent" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "tenantId" TEXT,
  "payloadHash" TEXT,
  "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaymentWebhookEvent_provider_eventId_key"
  ON "PaymentWebhookEvent"("provider", "eventId");

CREATE INDEX IF NOT EXISTS "PaymentWebhookEvent_tenantId_processedAt_idx"
  ON "PaymentWebhookEvent"("tenantId", "processedAt");

-- Seed / Upsert Approved US Staffing SaaS Plans
INSERT INTO "SubscriptionPlan" (
  "id", "code", "name", "description", "monthlyAiCredits",
  "priceMonthlyCents", "priceAnnualCents", "includedUsers", "maxUsers", "extraUserMonthlyCents",
  "maxCandidates", "maxCvFiles", "maxStorageMb", "maxActiveRequirements", "maxPublicIntakeLinks",
  "maxAutomationRules", "maxCustomFields", "auditLogRetentionDays",
  "aiCreditsOneTime", "bulkUploadEnabled", "csvImportEnabled", "customFormsEnabled",
  "rateMaskingEnabled", "roleBasedRateClearance", "complianceExportsEnabled", "topUpsEnabled",
  "aiEnabled", "allowByoKey", "actionCenterAgentEnabled", "isCustom", "active", "sortOrder", "updatedAt"
) VALUES
(
  'plan_free', 'free', '14-Day Starter Trial',
  '14-day workspace evaluation (no card required): 2 users, 50 candidates, 50 resumes (100 MB), 5 open jobs, 1 public intake link, and 100 one-time SquadAI credits.',
  100, 0, 0, 2, 2, 0,
  50, 50, 100, 5, 1,
  0, 0, 0,
  true, false, false, false,
  false, false, false, false,
  true, false, false, false, true, 1, CURRENT_TIMESTAMP
),
(
  'plan_starter', 'starter', 'Starter',
  'For solo & boutique US staffing desks ($199/mo): 5 users (+$35/seat up to 8), 5,000 candidates, 10 GB CV storage, 2,000 monthly AI credits, and Action Center AI.',
  2000, 19900, 198000, 5, 8, 3500,
  5000, 5000, 10240, NULL, NULL,
  3, 5, 30,
  false, true, true, false,
  true, false, false, true,
  true, false, true, false, true, 2, CURRENT_TIMESTAMP
),
(
  'plan_growth', 'growth', 'Growth',
  'Recommended for scaling multi-desk US agencies ($399/mo): 15 users (+$35/seat up to 20), 25,000 candidates, 50 GB CV storage, 6,000 monthly AI credits, and compliance exports.',
  6000, 39900, 396000, 15, 20, 3500,
  25000, 25000, 51200, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, false, true, false, true, 3, CURRENT_TIMESTAMP
),
(
  'plan_enterprise', 'enterprise', 'Enterprise',
  'Tailored high-volume plan with custom seats, storage, SLA, and optional Bring-Your-Own-Key AI.',
  0, 0, 0, NULL, NULL, 0,
  NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, true, true, true, true, 4, CURRENT_TIMESTAMP
),
(
  'plan_custom', 'custom', 'Custom Plan',
  'From $699/mo for 21+ users or high-volume operations: custom seats, storage, AI credits, retention, and optional BYO AI key.',
  0, 0, 0, NULL, NULL, 0,
  NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, true, true, true, true, 5, CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO UPDATE SET
  "name" = EXCLUDED."name",
  "description" = EXCLUDED."description",
  "monthlyAiCredits" = EXCLUDED."monthlyAiCredits",
  "priceMonthlyCents" = EXCLUDED."priceMonthlyCents",
  "priceAnnualCents" = EXCLUDED."priceAnnualCents",
  "includedUsers" = EXCLUDED."includedUsers",
  "maxUsers" = EXCLUDED."maxUsers",
  "extraUserMonthlyCents" = EXCLUDED."extraUserMonthlyCents",
  "maxCandidates" = EXCLUDED."maxCandidates",
  "maxCvFiles" = EXCLUDED."maxCvFiles",
  "maxStorageMb" = EXCLUDED."maxStorageMb",
  "maxActiveRequirements" = EXCLUDED."maxActiveRequirements",
  "maxPublicIntakeLinks" = EXCLUDED."maxPublicIntakeLinks",
  "maxAutomationRules" = EXCLUDED."maxAutomationRules",
  "maxCustomFields" = EXCLUDED."maxCustomFields",
  "auditLogRetentionDays" = EXCLUDED."auditLogRetentionDays",
  "aiCreditsOneTime" = EXCLUDED."aiCreditsOneTime",
  "bulkUploadEnabled" = EXCLUDED."bulkUploadEnabled",
  "csvImportEnabled" = EXCLUDED."csvImportEnabled",
  "customFormsEnabled" = EXCLUDED."customFormsEnabled",
  "rateMaskingEnabled" = EXCLUDED."rateMaskingEnabled",
  "roleBasedRateClearance" = EXCLUDED."roleBasedRateClearance",
  "complianceExportsEnabled" = EXCLUDED."complianceExportsEnabled",
  "topUpsEnabled" = EXCLUDED."topUpsEnabled",
  "aiEnabled" = EXCLUDED."aiEnabled",
  "allowByoKey" = EXCLUDED."allowByoKey",
  "actionCenterAgentEnabled" = EXCLUDED."actionCenterAgentEnabled",
  "isCustom" = EXCLUDED."isCustom",
  "active" = EXCLUDED."active",
  "sortOrder" = EXCLUDED."sortOrder",
  "updatedAt" = CURRENT_TIMESTAMP;

-- Safely initialize a 14-day trial window + 15-day read-only grace period for legacy `free` workspaces
-- that do not yet have trial timestamps or an active billing subscription.
UPDATE "TenantSubscription" ts
SET
  "trialStartedAt" = COALESCE(ts."trialStartedAt", CURRENT_TIMESTAMP),
  "trialEndsAt" = COALESCE(ts."trialEndsAt", CURRENT_TIMESTAMP + INTERVAL '14 days'),
  "trialReadOnlyEndsAt" = COALESCE(ts."trialReadOnlyEndsAt", CURRENT_TIMESTAMP + INTERVAL '29 days'),
  "billingStatus" = COALESCE(ts."billingStatus", 'trialing'),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" sp
WHERE ts."planId" = sp."id"
  AND sp."code" = 'free'
  AND ts."billingSubscriptionId" IS NULL
  AND ts."trialStartedAt" IS NULL;
