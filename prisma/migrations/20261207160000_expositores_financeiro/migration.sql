-- Etapa 5 — controle financeiro (só acrescenta; histórico preservado).
ALTER TABLE "resellers"
  ADD COLUMN "creditLimit" DECIMAL(12,2),
  ADD COLUMN "paymentTermDays" INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN "blockRestockWhenOverdue" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "blockRestockWhenOverLimit" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "display_settlements"
  ADD COLUMN "dueDate" TIMESTAMP(3),
  ADD COLUMN "paidAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

CREATE TABLE "settlement_payments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "settlementId" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cashMovementId" TEXT,
    "notes" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "settlement_payments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "settlement_payments_settlementId_idx" ON "settlement_payments"("settlementId");
CREATE INDEX "settlement_payments_tenantId_paidAt_idx" ON "settlement_payments"("tenantId", "paidAt");
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "display_settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "settlement_payments" ADD CONSTRAINT "settlement_payments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Histórico: vencimento dos acertos antigos = data do acerto + 7 dias.
UPDATE "display_settlements" SET "dueDate" = "createdAt" + INTERVAL '7 days' WHERE "dueDate" IS NULL;

-- Histórico: cada acerto já quitado ganha um pagamento único com o valor cheio.
INSERT INTO "settlement_payments" ("id", "tenantId", "settlementId", "amount", "paymentMethod", "paidAt", "cashMovementId", "userId", "createdAt")
SELECT 'bf_' || s."id", s."tenantId", s."id", s."netAmount", s."paymentMethod", s."paidAt", s."cashMovementId", s."userId", s."paidAt"
FROM "display_settlements" s
WHERE s."paidAt" IS NOT NULL AND s."netAmount" > 0 AND s."paymentMethod" IS NOT NULL;

UPDATE "display_settlements" SET "paidAmount" = "netAmount" WHERE "paidAt" IS NOT NULL;
