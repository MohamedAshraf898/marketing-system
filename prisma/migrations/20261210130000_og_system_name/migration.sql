-- The built-in name is now "OG System" (a name still left at the old default is renamed too).
ALTER TABLE "AppSettings" ALTER COLUMN "agencyName" SET DEFAULT 'OG System';
UPDATE "AppSettings" SET "agencyName" = 'OG System' WHERE "agencyName" = 'Famolya';
