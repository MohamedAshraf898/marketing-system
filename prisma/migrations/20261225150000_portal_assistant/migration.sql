-- Questions the portal assistant did not understand
CREATE TABLE "AssistantMiss" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantMiss_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AssistantMiss_createdAt_idx" ON "AssistantMiss"("createdAt");
CREATE INDEX "AssistantMiss_clientId_idx" ON "AssistantMiss"("clientId");
ALTER TABLE "AssistantMiss" ADD CONSTRAINT "AssistantMiss_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only the server reads it
ALTER TABLE "AssistantMiss" ENABLE ROW LEVEL SECURITY;
