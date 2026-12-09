ALTER TABLE "ServiceItem" ADD COLUMN "priceType" TEXT NOT NULL DEFAULT 'FIXED';
ALTER TABLE "ServiceItem" ADD COLUMN "minSpend" DOUBLE PRECISION;
ALTER TABLE "ServiceItem" ADD COLUMN "deliveryDays" INTEGER;
ALTER TABLE "Request" ADD COLUMN "serviceItemId" TEXT;
CREATE INDEX "Request_serviceItemId_idx" ON "Request"("serviceItemId");
ALTER TABLE "Request" ADD CONSTRAINT "Request_serviceItemId_fkey" FOREIGN KEY ("serviceItemId") REFERENCES "ServiceItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
