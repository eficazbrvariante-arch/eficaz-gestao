-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "commissionDisabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "commissionDisabledAt" TIMESTAMP(3);
