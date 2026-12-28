-- Caixa dos Expositores, separado do caixa da loja. Só acrescenta: nada existente muda.
-- AlterTable
ALTER TABLE "users" ADD COLUMN "canAccessDisplayCash" BOOLEAN NOT NULL DEFAULT false;

-- CreateEnum
CREATE TYPE "DisplayCashEntryType" AS ENUM ('IN', 'OUT');

-- CreateTable
CREATE TABLE "display_cash_entries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" "DisplayCashEntryType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "description" TEXT NOT NULL,
    "settlementId" TEXT,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "display_cash_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "display_cash_entries_tenantId_createdAt_idx" ON "display_cash_entries"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "display_cash_entries" ADD CONSTRAINT "display_cash_entries_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
