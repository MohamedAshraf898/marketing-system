-- a task (and a template) can have two reviewers, who review one after the other
ALTER TABLE "Task" ADD COLUMN "reviewer2Id" TEXT;
ALTER TABLE "Task" ADD COLUMN "reviewStep" INTEGER NOT NULL DEFAULT 1;
CREATE INDEX "Task_reviewer2Id_idx" ON "Task"("reviewer2Id");
ALTER TABLE "Task" ADD CONSTRAINT "Task_reviewer2Id_fkey" FOREIGN KEY ("reviewer2Id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TaskTemplate" ADD COLUMN "reviewer2Id" TEXT;
