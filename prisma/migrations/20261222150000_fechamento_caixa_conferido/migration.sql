-- Conferência, pela loja, da cópia do fechamento de caixa do representante.
-- Colunas novas e opcionais: nada muda nos fechamentos existentes.
ALTER TABLE "reseller_cash_closings" ADD COLUMN "reviewedAt" TIMESTAMP(3);
ALTER TABLE "reseller_cash_closings" ADD COLUMN "reviewedByName" TEXT;

CREATE INDEX "reseller_cash_closings_tenantId_reviewedAt_idx" ON "reseller_cash_closings"("tenantId", "reviewedAt");
