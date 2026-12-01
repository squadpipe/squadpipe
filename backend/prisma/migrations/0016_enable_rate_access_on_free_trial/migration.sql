-- Allow Rate Access (toggle Masked / Visible rates on team members) on the Free Trial plan too
UPDATE "SubscriptionPlan"
SET
  "rateMaskingEnabled" = true,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'free';
