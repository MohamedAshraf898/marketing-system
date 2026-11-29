-- AlterTable
ALTER TABLE "User" ADD COLUMN     "jobRoles" "JobRole"[] DEFAULT ARRAY[]::"JobRole"[];


-- existing members keep their one job role
UPDATE "User" SET "jobRoles" = ARRAY["jobRole"] WHERE "jobRole" IS NOT NULL;
