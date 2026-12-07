-- Rede de Expositores v2 — Etapa 2: descontos e brindes no PDV do portal.
-- Só acrescenta colunas (com padrão ou nulas). Vendas antigas ficam como estão.

-- AlterTable
ALTER TABLE "reseller_sales" ADD COLUMN "subtotal" DECIMAL(12,2),
ADD COLUMN "discountTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN "belowTransfer" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "pinAuthorized" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "reseller_sale_items" ADD COLUMN "listPrice" DECIMAL(10,2),
ADD COLUMN "discount" DECIMAL(12,2) NOT NULL DEFAULT 0;
