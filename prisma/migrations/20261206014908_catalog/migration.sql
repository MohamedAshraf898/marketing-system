-- CreateEnum
CREATE TYPE "StaffRequestType" AS ENUM ('TASK_POSTPONE', 'SALARY_RAISE', 'ADVANCE', 'EQUIPMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "StaffRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ServiceOrderStatus" AS ENUM ('AWAITING_DEPOSIT', 'DEPOSIT_PAID', 'CONFIRMED', 'BALANCE_PAID', 'CANCELLED');

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "businessModel" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "receivedAt" TIMESTAMP(3),
ADD COLUMN     "receivedById" TEXT,
ADD COLUMN     "units" DOUBLE PRECISION,
ADD COLUMN     "workType" TEXT;

-- AlterTable
ALTER TABLE "TaskTemplate" ADD COLUMN     "reviewerId" TEXT,
ADD COLUMN     "units" DOUBLE PRECISION,
ADD COLUMN     "workType" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "responsibilities" TEXT,
ADD COLUMN     "weeklyUnitsTarget" INTEGER;

-- CreateTable
CREATE TABLE "JobProfile" (
    "jobRole" "JobRole" NOT NULL,
    "responsibilities" TEXT,
    "weeklyUnitsTarget" INTEGER NOT NULL DEFAULT 0,
    "unitLabel" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobProfile_pkey" PRIMARY KEY ("jobRole")
);

-- CreateTable
CREATE TABLE "StaffRequest" (
    "id" TEXT NOT NULL,
    "type" "StaffRequestType" NOT NULL,
    "status" "StaffRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requesterId" TEXT NOT NULL,
    "taskId" TEXT,
    "requestedDate" TIMESTAMP(3),
    "amount" DOUBLE PRECISION,
    "reason" TEXT NOT NULL,
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceItem" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "description" TEXT,
    "price" DOUBLE PRECISION NOT NULL,
    "workType" TEXT,
    "templateId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceOrder" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdById" TEXT,
    "items" TEXT NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "notes" TEXT,
    "status" "ServiceOrderStatus" NOT NULL DEFAULT 'AWAITING_DEPOSIT',
    "depositPaidAt" TIMESTAMP(3),
    "depositRef" TEXT,
    "depositLink" TEXT,
    "balancePaidAt" TIMESTAMP(3),
    "balanceRef" TEXT,
    "balanceLink" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "taskIds" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "fileId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatRead" (
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatRead_pkey" PRIMARY KEY ("clientId","userId")
);

-- CreateTable
CREATE TABLE "ProfitSettings" (
    "clientId" TEXT NOT NULL,
    "cogsPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tabbySharePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tabbyFeePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tamaraSharePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tamaraFeePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "shippingPerOrder" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otherMonthly" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfitSettings_pkey" PRIMARY KEY ("clientId")
);

-- CreateIndex
CREATE INDEX "StaffRequest_requesterId_createdAt_idx" ON "StaffRequest"("requesterId", "createdAt");

-- CreateIndex
CREATE INDEX "StaffRequest_status_type_idx" ON "StaffRequest"("status", "type");

-- CreateIndex
CREATE INDEX "StaffRequest_taskId_idx" ON "StaffRequest"("taskId");

-- CreateIndex
CREATE INDEX "ServiceItem_active_position_idx" ON "ServiceItem"("active", "position");

-- CreateIndex
CREATE INDEX "ServiceOrder_clientId_createdAt_idx" ON "ServiceOrder"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceOrder_status_idx" ON "ServiceOrder"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceOrder_number_key" ON "ServiceOrder"("number");

-- CreateIndex
CREATE INDEX "ChatMessage_clientId_createdAt_idx" ON "ChatMessage"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX "Task_receivedAt_idx" ON "Task"("receivedAt");


-- Tasks already being worked on before "Received" existed count as received.
UPDATE "Task" SET "receivedAt" = "updatedAt", "receivedById" = "assignedToId" WHERE "receivedAt" IS NULL AND "status" <> 'TODO';
