-- Mensagens dos PDVs dos expositores. Nulo = aviso do PDV da loja (todos os já existentes).
-- AlterTable
ALTER TABLE "pdv_notices" ADD COLUMN "resellerId" TEXT;

-- CreateIndex
CREATE INDEX "pdv_notices_tenantId_resellerId_createdAt_idx" ON "pdv_notices"("tenantId", "resellerId", "createdAt");
