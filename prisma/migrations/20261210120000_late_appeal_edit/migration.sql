-- A decided late appeal can be changed later: who changed it last, and when.
ALTER TABLE "LateAppeal" ADD COLUMN "editedById" TEXT;
ALTER TABLE "LateAppeal" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "LateAppeal" ADD CONSTRAINT "LateAppeal_editedById_fkey" FOREIGN KEY ("editedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
