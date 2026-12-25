-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeadMessageStep" ADD VALUE 'MEETING_DAY';
ALTER TYPE "LeadMessageStep" ADD VALUE 'MEETING_HOUR';
ALTER TYPE "LeadMessageStep" ADD VALUE 'NO_SHOW';

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "paymentAt" TIMESTAMP(3),
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "paymentStatus" TEXT NOT NULL DEFAULT 'UNPAID';

-- AlterTable
ALTER TABLE "ServiceItem" ADD COLUMN     "fullAt" TIMESTAMP(3),
ADD COLUMN     "outsideFee" DOUBLE PRECISION,
ADD COLUMN     "overPercent" DOUBLE PRECISION,
ADD COLUMN     "priceFrom" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "salesShare" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "spendIncluded" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "ServiceOrder" ADD COLUMN     "expiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "activity" TEXT,
ADD COLUMN     "callOk" BOOLEAN,
ADD COLUMN     "callOkAt" TIMESTAMP(3),
ADD COLUMN     "emirate" TEXT,
ADD COLUMN     "noShows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "offering" TEXT,
ADD COLUMN     "priority" INTEGER,
ADD COLUMN     "projectStage" TEXT,
ADD COLUMN     "ready" TEXT,
ADD COLUMN     "saidSelling" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ServiceWaiting" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "leadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "ServiceWaiting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadTurn" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LeadTurn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServiceWaiting_serviceId_doneAt_idx" ON "ServiceWaiting"("serviceId", "doneAt");

-- CreateIndex
CREATE INDEX "ServiceWaiting_clientId_idx" ON "ServiceWaiting"("clientId");

-- CreateIndex
CREATE INDEX "Lead_priority_createdAt_idx" ON "Lead"("priority", "createdAt");

-- AddForeignKey
ALTER TABLE "ServiceWaiting" ADD CONSTRAINT "ServiceWaiting_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "ServiceItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceWaiting" ADD CONSTRAINT "ServiceWaiting_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Only the server reads these tables
ALTER TABLE "ServiceWaiting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeadTurn" ENABLE ROW LEVEL SECURITY;

-- Clients who already paid an order's halves
UPDATE "Client" c SET "paymentStatus" = CASE WHEN o."balancePaidAt" IS NULL THEN 'HALF' ELSE 'FULL' END,
  "paymentMethod" = CASE WHEN o."depositRef" LIKE 'nomod:%' THEN 'LINK' ELSE 'BANK' END,
  "paymentAt" = COALESCE(o."balancePaidAt", o."depositPaidAt")
FROM (SELECT DISTINCT ON ("clientId") * FROM "ServiceOrder" WHERE "depositPaidAt" IS NOT NULL ORDER BY "clientId", "createdAt" DESC) o
WHERE o."clientId" = c."id";

-- The split of new website leads, and the form's own token
ALTER TABLE "User" ADD COLUMN "takesLeads" BOOLEAN NOT NULL DEFAULT true;
UPDATE "User" SET "takesLeads" = false WHERE "name" ILIKE 'test%';
ALTER TABLE "Lead" ADD COLUMN "formToken" TEXT;
CREATE UNIQUE INDEX "Lead_formToken_key" ON "Lead"("formToken");
