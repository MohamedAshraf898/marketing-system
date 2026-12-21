-- CreateEnum
CREATE TYPE "LeadStage" AS ENUM ('NEW', 'BOOKED', 'MET', 'INVOICED', 'WON', 'NO_REPLY', 'NOT_FIT', 'DEFERRED');

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "requestId" TEXT,
    "accountManagerId" TEXT,
    "stage" "LeadStage" NOT NULL DEFAULT 'NEW',
    "stageChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "score" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "needs" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'ar',
    "step2At" TIMESTAMP(3),
    "link" TEXT,
    "sales" TEXT,
    "adSpend" TEXT,
    "problem" TEXT,
    "startWhen" TEXT,
    "message" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "utmTerm" TEXT,
    "fbclid" TEXT,
    "fbc" TEXT,
    "fbp" TEXT,
    "landingUrl" TEXT,
    "referrer" TEXT,
    "bookedAt" TIMESTAMP(3),
    "bookingRef" TEXT,
    "meetingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Lead_token_key" ON "Lead"("token");

-- CreateIndex
CREATE INDEX "Lead_stage_createdAt_idx" ON "Lead"("stage", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_clientId_idx" ON "Lead"("clientId");

-- CreateIndex
CREATE INDEX "Lead_email_idx" ON "Lead"("email");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Supabase: no access through the public Data API (the app connects as the owner and is not affected)
ALTER TABLE "Lead" ENABLE ROW LEVEL SECURITY;
