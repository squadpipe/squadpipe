-- Promote `enterprise` from custom-only to the self-serve $699/month tier
-- ($580/mo annual = $6,960/yr), keeping `custom` for manual sales-activated plans (51+ users / BYO Key).

-- 1) Protect any existing workspace that previously received bespoke custom limits on `plan_enterprise`
--    by moving it onto `plan_custom` before `plan_enterprise` switches to fixed limits.
UPDATE "TenantSubscription" ts
SET
  "planId" = 'plan_custom',
  "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" sp
WHERE ts."planId" = sp."id"
  AND sp."code" = 'enterprise'
  AND (
    ts."customPlanName" IS NOT NULL
    OR ts."customMonthlyCredits" IS NOT NULL
    OR ts."customMaxUsers" IS NOT NULL
    OR ts."customMaxCandidates" IS NOT NULL
    OR ts."customMaxStorageMb" IS NOT NULL
    OR ts."customAllowByoKey" IS NOT NULL
  )
  AND EXISTS (SELECT 1 FROM "SubscriptionPlan" cp WHERE cp."id" = 'plan_custom');

-- 2) Upsert fixed Enterprise ($699/mo) and tailored manual Custom Plan definitions.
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
  'plan_enterprise', 'enterprise', 'Enterprise',
  'For multi-office & high-volume staffing teams ($699/mo): 30 users (+$35/seat up to 50), 100,000 candidates, 200 GB CV storage, 15,000 monthly AI credits, and compliance exports.',
  15000, 69900, 696000, 30, 50, 3500,
  100000, 100000, 204800, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, false, true, false, true, 4, CURRENT_TIMESTAMP
),
(
  'plan_custom', 'custom', 'Custom Plan',
  'For 51+ users or bespoke requirements: custom users, candidate caps, storage, AI credits, retention, SLA, and optional BYO AI key.',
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
