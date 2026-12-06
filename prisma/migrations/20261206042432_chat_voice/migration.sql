-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "audioDurationMs" INTEGER;

-- AlterTable
ALTER TABLE "TeamMessage" ADD COLUMN     "attachmentKey" TEXT,
ADD COLUMN     "attachmentMime" TEXT,
ADD COLUMN     "attachmentName" TEXT,
ADD COLUMN     "attachmentSize" INTEGER,
ADD COLUMN     "audioDurationMs" INTEGER;

