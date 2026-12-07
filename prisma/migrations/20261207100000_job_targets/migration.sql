-- Job targets: what is counted (pieces / accounts / sites), per which period, and an optional hand-typed monthly target.
CREATE TYPE "TargetKind" AS ENUM ('PIECES', 'ACCOUNTS', 'SITES');
CREATE TYPE "TargetPeriod" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

ALTER TABLE "User" ADD COLUMN "targetKind" "TargetKind",
ADD COLUMN "targetPeriod" "TargetPeriod",
ADD COLUMN "monthlyTarget" INTEGER;

ALTER TABLE "JobProfile" ADD COLUMN "targetKind" "TargetKind" NOT NULL DEFAULT 'PIECES',
ADD COLUMN "targetPeriod" "TargetPeriod" NOT NULL DEFAULT 'WEEKLY',
ADD COLUMN "monthlyTarget" INTEGER;
