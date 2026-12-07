-- Rede de Expositores v2 — Etapa 1: movimentação no momento da venda do portal.
-- Só acrescenta (tipos, colunas e índice). A única restrição afrouxada é
-- display_movements.userId, que passa a aceitar nulo para vendas feitas pelo
-- representante no portal (sem usuário da loja). Nenhum dado é alterado.

-- AlterEnum
ALTER TYPE "DisplayMovementType" ADD VALUE 'SALE_CANCEL';
ALTER TYPE "DisplayMovementType" ADD VALUE 'LOSS';

-- AlterTable
ALTER TABLE "display_movements" ADD COLUMN "costPrice" DECIMAL(10,2),
ADD COLUMN "resellerSaleId" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "reseller_sale_items" ADD COLUMN "costPrice" DECIMAL(10,2);

-- CreateIndex
CREATE INDEX "display_movements_resellerSaleId_idx" ON "display_movements"("resellerSaleId");

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_resellerSaleId_fkey" FOREIGN KEY ("resellerSaleId") REFERENCES "reseller_sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;
