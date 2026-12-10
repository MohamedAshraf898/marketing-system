-- Client home: the weekly sales target, and campaign dates Meta sent as "no date" (the 1969/1970 epoch) cleared.
ALTER TABLE "Client" ADD COLUMN "weeklySalesTarget" DOUBLE PRECISION;
UPDATE "Campaign" SET "startDate" = NULL WHERE "startDate" < '2000-01-01';
UPDATE "Campaign" SET "endDate" = NULL WHERE "endDate" < '2000-01-01';
