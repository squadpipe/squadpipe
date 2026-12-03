-- Add two-way reply conversation thread table for Help & Support / Account Requests
CREATE TABLE IF NOT EXISTS "TenantAccountRequestReply" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "authorType" TEXT NOT NULL,
  "authorEmail" TEXT NOT NULL,
  "authorName" TEXT,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantAccountRequestReply_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantAccountRequestReply_requestId_fkey"
    FOREIGN KEY ("requestId") REFERENCES "TenantAccountRequest"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "TenantAccountRequestReply_requestId_createdAt_idx"
  ON "TenantAccountRequestReply"("requestId", "createdAt");
