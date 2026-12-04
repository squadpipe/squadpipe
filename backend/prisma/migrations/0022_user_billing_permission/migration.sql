-- Add explicit Super-Admin-delegated billing permission flag on User
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "canManageBilling" BOOLEAN NOT NULL DEFAULT false;
