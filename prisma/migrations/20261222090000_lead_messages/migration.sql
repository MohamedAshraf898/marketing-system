-- Client machine step 2: the lead's messages (welcome + five follow-ups) and what stops them.
ALTER TABLE "Lead" ADD COLUMN "waId" TEXT,
  ADD COLUMN "repliedAt" TIMESTAMP(3),
  ADD COLUMN "lastReply" TEXT,
  ADD COLUMN "optedOutAt" TIMESTAMP(3),
  ADD COLUMN "followUpStoppedAt" TIMESTAMP(3),
  ADD COLUMN "stopReason" TEXT;
CREATE INDEX "Lead_waId_idx" ON "Lead"("waId");
UPDATE "Lead" SET "waId" = regexp_replace("phone", '\D', '', 'g') WHERE "waId" IS NULL;

CREATE TYPE "LeadMessageStep" AS ENUM ('WELCOME', 'F1', 'F2', 'F3', 'F4', 'F5', 'BOOKED');
CREATE TYPE "LeadMessageStatus" AS ENUM ('SENT', 'FAILED', 'SKIPPED');

CREATE TABLE "LeadMessage" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "step" "LeadMessageStep" NOT NULL,
    "channel" TEXT NOT NULL,
    "status" "LeadMessageStatus" NOT NULL,
    "reason" TEXT,
    "providerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeadMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LeadMessage_leadId_step_channel_key" ON "LeadMessage"("leadId", "step", "channel");
CREATE INDEX "LeadMessage_createdAt_idx" ON "LeadMessage"("createdAt");
ALTER TABLE "LeadMessage" ADD CONSTRAINT "LeadMessage_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LeadMessage" ENABLE ROW LEVEL SECURITY;
