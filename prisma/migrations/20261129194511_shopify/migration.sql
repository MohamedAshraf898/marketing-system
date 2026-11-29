-- CreateTable
CREATE TABLE "ShopifyStore" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "shopDomain" TEXT NOT NULL,
    "shopName" TEXT,
    "currency" TEXT,
    "timezone" TEXT,
    "authType" TEXT NOT NULL,
    "appClientId" TEXT,
    "secretEnc" TEXT NOT NULL,
    "tokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "secretHint" TEXT NOT NULL,
    "scopes" TEXT,
    "connectedById" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "lastSyncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifyStore_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyDaily" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "orders" INTEGER NOT NULL DEFAULT 0,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "discounts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "refunds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "itemsSold" INTEGER NOT NULL DEFAULT 0,
    "cancelled" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifyDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyProductDaily" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "revenue" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "ShopifyProductDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopifyOrder" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "placedAt" TIMESTAMP(3) NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "refunded" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "items" INTEGER NOT NULL DEFAULT 0,
    "financialStatus" TEXT,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopifyOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyStore_clientId_key" ON "ShopifyStore"("clientId");

-- CreateIndex
CREATE INDEX "ShopifyDaily_clientId_date_idx" ON "ShopifyDaily"("clientId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyDaily_clientId_date_key" ON "ShopifyDaily"("clientId", "date");

-- CreateIndex
CREATE INDEX "ShopifyProductDaily_clientId_date_idx" ON "ShopifyProductDaily"("clientId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyProductDaily_clientId_date_title_key" ON "ShopifyProductDaily"("clientId", "date", "title");

-- CreateIndex
CREATE INDEX "ShopifyOrder_clientId_placedAt_idx" ON "ShopifyOrder"("clientId", "placedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ShopifyOrder_clientId_externalId_key" ON "ShopifyOrder"("clientId", "externalId");

-- AddForeignKey
ALTER TABLE "ShopifyStore" ADD CONSTRAINT "ShopifyStore_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopifyDaily" ADD CONSTRAINT "ShopifyDaily_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopifyProductDaily" ADD CONSTRAINT "ShopifyProductDaily_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShopifyOrder" ADD CONSTRAINT "ShopifyOrder_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Supabase: keep the tables closed to the public Data API (the app connects as the table owner, which RLS does not restrict)
ALTER TABLE "ShopifyStore" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopifyDaily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopifyProductDaily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShopifyOrder" ENABLE ROW LEVEL SECURITY;
