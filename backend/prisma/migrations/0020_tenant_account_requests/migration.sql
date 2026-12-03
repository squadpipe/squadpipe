-- Add customer Billing / Account Team Request inbox table for Admin Console
CREATE TABLE IF NOT EXISTS "TenantAccountRequest" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "requesterUserId" TEXT,
  "requesterEmail" TEXT NOT NULL,
  "requesterName" TEXT,
  "agencyName" TEXT,
  "requestType" TEXT NOT NULL DEFAULT 'CUSTOM_QUOTE',
  "currentPlanCode" TEXT,
  "requestedSeats" INTEGER,
  "requestedCandidates" INTEGER,
  "requestedAiCredits" INTEGER,
  "preferredInterval" TEXT,
  "contactPhone" TEXT,
  "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "adminNotes" TEXT,
  "resolvedByEmail" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantAccountRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TenantAccountRequest_tenantId_createdAt_idx"
  ON "TenantAccountRequest"("tenantId", "createdAt");

CREATE INDEX IF NOT EXISTS "TenantAccountRequest_status_createdAt_idx"
  ON "TenantAccountRequest"("status", "createdAt");
