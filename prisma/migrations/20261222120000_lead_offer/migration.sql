-- Client machine step 3: the offer (services, deposit invoice, 50% link), payment, portal login and registration form.
ALTER TABLE "Lead" ADD COLUMN "orderId" TEXT,
  ADD COLUMN "invoiceId" TEXT,
  ADD COLUMN "offerSentAt" TIMESTAMP(3),
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "portalUserId" TEXT;
CREATE UNIQUE INDEX "Lead_orderId_key" ON "Lead"("orderId");

ALTER TYPE "LeadMessageStep" ADD VALUE 'INVOICE';
ALTER TYPE "LeadMessageStep" ADD VALUE 'INVOICE_REMINDER';
ALTER TYPE "LeadMessageStep" ADD VALUE 'PORTAL';

ALTER TABLE "Client" ADD COLUMN "intake" TEXT, ADD COLUMN "intakeAt" TIMESTAMP(3);

CREATE TABLE "UserToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserToken_tokenHash_key" ON "UserToken"("tokenHash");
CREATE INDEX "UserToken_userId_idx" ON "UserToken"("userId");
ALTER TABLE "UserToken" ADD CONSTRAINT "UserToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserToken" ENABLE ROW LEVEL SECURITY;
