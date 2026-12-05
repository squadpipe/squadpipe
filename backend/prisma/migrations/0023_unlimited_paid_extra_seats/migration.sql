-- Remove extra-seat upper limits (`maxUsers = NULL`) on paid self-serve plans
-- (`starter`, `growth`, `enterprise`) so teams can add as many paid extra seats as they choose,
-- while keeping `free` trial strictly capped at 2 seats (`maxUsers = 2`).

UPDATE "SubscriptionPlan"
SET
  "maxUsers" = NULL,
  "description" = 'For solo & boutique US staffing desks ($199/mo): 5 users included (+$35/seat per extra user), 5,000 candidates, 10 GB CV storage, 2,000 monthly AI credits, and Action Center AI.',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'starter';

UPDATE "SubscriptionPlan"
SET
  "maxUsers" = NULL,
  "description" = 'Recommended for scaling multi-desk US agencies ($399/mo): 15 users included (+$35/seat per extra user), 25,000 candidates, 50 GB CV storage, 6,000 monthly AI credits, and compliance exports.',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'growth';

UPDATE "SubscriptionPlan"
SET
  "maxUsers" = NULL,
  "description" = 'For multi-office & high-volume staffing teams ($699/mo): 30 users included (+$35/seat per extra user), 100,000 candidates, 200 GB CV storage, 15,000 monthly AI credits, and compliance exports.',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'enterprise';

UPDATE "SubscriptionPlan"
SET
  "description" = 'For bespoke requirements: custom users, candidate caps, storage, AI credits, retention, SLA, and optional BYO AI key.',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" = 'custom';
