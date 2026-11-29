-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN     "lateExcused" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "LateAppeal" (
    "id" TEXT NOT NULL,
    "attendanceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lateMinutes" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LateAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LateAppeal_attendanceId_key" ON "LateAppeal"("attendanceId");

-- CreateIndex
CREATE INDEX "LateAppeal_status_createdAt_idx" ON "LateAppeal"("status", "createdAt");

-- CreateIndex
CREATE INDEX "LateAppeal_userId_createdAt_idx" ON "LateAppeal"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "LateAppeal" ADD CONSTRAINT "LateAppeal_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "Attendance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateAppeal" ADD CONSTRAINT "LateAppeal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateAppeal" ADD CONSTRAINT "LateAppeal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supabase: keep the table closed to the public Data API (the app connects as the table owner, which RLS does not restrict)
ALTER TABLE "LateAppeal" ENABLE ROW LEVEL SECURITY;
