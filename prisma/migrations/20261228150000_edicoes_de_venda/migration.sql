-- Histórico das edições de venda feitas no caixa aberto, com a foto de quem editou. Só acrescenta.
-- CreateTable
CREATE TABLE "sale_edits" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "photo" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sale_edits_saleId_createdAt_idx" ON "sale_edits"("saleId", "createdAt");

-- AddForeignKey
ALTER TABLE "sale_edits" ADD CONSTRAINT "sale_edits_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_edits" ADD CONSTRAINT "sale_edits_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;
