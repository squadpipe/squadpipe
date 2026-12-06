-- Roll out 4-tier team-bucket pricing (Starter 3, Team 6, Growth 12, Enterprise 24, Custom 25+)
-- and retire self-serve per-seat extra-user add-ons (`extraUserMonthlyCents = 0`).

-- 1) Grandfather any existing workspace on `starter`, `growth`, or `enterprise` whose current
--    active/invited team size or legacy purchased extra seats exceed the new fixed bucket cap
--    so no active customer loses access upon migration.
UPDATE "TenantSubscription" ts
SET
  "customMaxUsers" = GREATEST(
    COALESCE((
      SELECT COUNT(*)::int
      FROM "User" u
      WHERE u."tenantId" = ts."tenantId"
        AND u."status"::text IN ('ACTIVE', 'INVITED')
    ), 0),
    (CASE sp."code"
      WHEN 'starter' THEN 5
      WHEN 'growth' THEN 15
      WHEN 'enterprise' THEN 30
      ELSE 0
    END) + GREATEST(0, COALESCE(ts."purchasedExtraSeats", 0))
  ),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" sp
WHERE ts."planId" = sp."id"
  AND ts."customMaxUsers" IS NULL
  AND sp."code" IN ('starter', 'growth', 'enterprise')
  AND (
    COALESCE(ts."purchasedExtraSeats", 0) > 0
    OR COALESCE((
      SELECT COUNT(*)::int
      FROM "User" u
      WHERE u."tenantId" = ts."tenantId"
        AND u."status"::text IN ('ACTIVE', 'INVITED')
    ), 0) > (CASE sp."code"
      WHEN 'starter' THEN 3
      WHEN 'growth' THEN 12
      WHEN 'enterprise' THEN 24
      ELSE 0
    END)
  );

UPDATE "TenantSubscription" ts
SET
  "customMaxCandidates" = GREATEST(5000, COALESCE((
    SELECT COUNT(*)::int
    FROM "Candidate" c
    WHERE c."tenantId" = ts."tenantId"
  ), 0)),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "SubscriptionPlan" sp
WHERE ts."planId" = sp."id"
  AND ts."customMaxCandidates" IS NULL
  AND sp."code" = 'starter'
  AND COALESCE((
    SELECT COUNT(*)::int
    FROM "Candidate" c
    WHERE c."tenantId" = ts."tenantId"
  ), 0) > 4000;

-- 2) Upsert the 4 self-serve team-bucket tiers + Custom Scale (`25+` users).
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
  'plan_starter', 'starter', 'Starter',
  'For solo & boutique staffing desks ($178/mo): 3 users included, 4,000 candidates, 10 GB CV storage, 1,500 monthly AI credits, and Action Center AI.',
  1500, 17800, 177600, 3, 3, 0,
  4000, 4000, 10240, NULL, NULL,
  3, 5, 30,
  false, true, true, false,
  true, false, false, true,
  true, false, true, false, true, 2, CURRENT_TIMESTAMP
),
(
  'plan_team', 'team', 'Team',
  'For growing 4-6 person recruiting desks ($288/mo): 6 users included, 12,000 candidates, 25 GB CV storage, 4,000 monthly AI credits, and Custom Intake Forms.',
  4000, 28800, 285600, 6, 6, 0,
  12000, 12000, 25600, NULL, NULL,
  10, 10, 60,
  false, true, true, true,
  true, false, false, true,
  true, false, true, false, true, 3, CURRENT_TIMESTAMP
),
(
  'plan_growth', 'growth', 'Growth',
  'Recommended for scaling multi-desk US agencies ($372/mo): 12 users included, 30,000 candidates, 60 GB CV storage, 8,000 monthly AI credits, and compliance exports.',
  8000, 37200, 374400, 12, 12, 0,
  30000, 30000, 61440, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, false, true, false, true, 4, CURRENT_TIMESTAMP
),
(
  'plan_enterprise', 'enterprise', 'Enterprise',
  'For high-volume multi-office teams up to 24 seats ($582/mo): 24 users included, 100,000 candidates, 200 GB CV storage, 20,000 monthly AI credits, and compliance exports.',
  20000, 58200, 580800, 24, 24, 0,
  100000, 100000, 204800, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, false, true, false, true, 5, CURRENT_TIMESTAMP
),
(
  'plan_custom', 'custom', 'Custom Plan',
  'For 25+ users or bespoke operations: custom users, candidate caps, storage, AI credits, retention, and optional BYO AI key.',
  0, 0, 0, NULL, NULL, 0,
  NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL,
  false, true, true, true,
  true, true, true, true,
  true, true, true, true, true, 6, CURRENT_TIMESTAMP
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
