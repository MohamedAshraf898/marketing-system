-- The new home page asks the industry after the lead is created, and two more questions: the goal and who decides.
ALTER TABLE "Lead" ALTER COLUMN "industry" DROP NOT NULL,
ADD COLUMN     "decision" TEXT,
ADD COLUMN     "goal" TEXT;
