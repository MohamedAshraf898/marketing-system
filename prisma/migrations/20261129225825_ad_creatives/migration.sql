-- CreateTable
CREATE TABLE "AdCreative" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT,
    "format" TEXT,
    "thumbnailUrl" TEXT,
    "imageUrl" TEXT,
    "headline" TEXT,
    "body" TEXT,
    "callToAction" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdCreative_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdCreativeDaily" (
    "id" TEXT NOT NULL,
    "adId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "spend" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reach" INTEGER NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "conversions" INTEGER NOT NULL DEFAULT 0,
    "conversionValue" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "AdCreativeDaily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdCreative_campaignId_idx" ON "AdCreative"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "AdCreative_clientId_externalId_key" ON "AdCreative"("clientId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "AdCreativeDaily_adId_date_key" ON "AdCreativeDaily"("adId", "date");

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreative" ADD CONSTRAINT "AdCreative_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCreativeDaily" ADD CONSTRAINT "AdCreativeDaily_adId_fkey" FOREIGN KEY ("adId") REFERENCES "AdCreative"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Same as the other tables: only the server (service role) reads these, never the public API.
ALTER TABLE "AdCreative" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdCreativeDaily" ENABLE ROW LEVEL SECURITY;
