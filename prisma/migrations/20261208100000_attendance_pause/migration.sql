-- the break button becomes Pause: why, and when the person will be back
ALTER TABLE "AttendanceBreak" ADD COLUMN "reason" TEXT;
ALTER TABLE "AttendanceBreak" ADD COLUMN "backAt" TIMESTAMP(3);
