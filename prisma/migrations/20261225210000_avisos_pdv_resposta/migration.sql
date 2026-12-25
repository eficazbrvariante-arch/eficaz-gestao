-- AlterTable
ALTER TABLE "pdv_notices" ADD COLUMN     "repliedAt" TIMESTAMP(3),
ADD COLUMN     "repliedByName" TEXT,
ADD COLUMN     "reply" TEXT;

