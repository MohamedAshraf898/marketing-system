-- Client machine step 4: the weekly Meta custom audience of website leads who never replied.
CREATE TABLE "LeadAudience" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "adAccountId" TEXT,
    "audienceId" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastCount" INTEGER,
    "lastInvalid" INTEGER,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeadAudience_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "LeadAudience" ENABLE ROW LEVEL SECURITY;
