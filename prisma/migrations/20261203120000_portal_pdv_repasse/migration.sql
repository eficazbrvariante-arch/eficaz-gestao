-- Portal do Representante: PDV de atendimento, repasse por produto, fechamento de caixa e PIN.
-- Só acrescenta: colunas opcionais/com padrão e tabelas novas. Os preços de revendedor passam
-- a aceitar nulo (só o repasse pode estar definido). Nada existente é apagado.


-- CreateEnum
CREATE TYPE "ResellerSaleStatus" AS ENUM ('COMPLETED', 'CANCELED');

-- AlterTable
ALTER TABLE "resellers" ADD COLUMN     "portalPinHash" TEXT;

-- AlterTable
ALTER TABLE "display_items" ADD COLUMN     "transferPrice" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "display_movements" ADD COLUMN     "transferPrice" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "display_settlements" ADD COLUMN     "unregisteredItems" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "reseller_default_prices" ADD COLUMN     "transferPrice" DECIMAL(10,2),
ALTER COLUMN "price" DROP NOT NULL;

-- AlterTable
ALTER TABLE "reseller_product_prices" ADD COLUMN     "transferPrice" DECIMAL(10,2),
ALTER COLUMN "price" DROP NOT NULL;

-- AlterTable
ALTER TABLE "reseller_sessions" ADD COLUMN     "adminUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "reseller_sales" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "clientRequestId" TEXT NOT NULL,
    "status" "ResellerSaleStatus" NOT NULL DEFAULT 'COMPLETED',
    "paymentMethod" "PaymentMethod" NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "transferTotal" DECIMAL(12,2) NOT NULL,
    "itemsCount" INTEGER NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "closingId" TEXT,
    "settlementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reseller_sale_items" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "transferPrice" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "reseller_sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reseller_cash_closings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "salesCount" INTEGER NOT NULL,
    "itemsSold" INTEGER NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "transferTotal" DECIMAL(12,2) NOT NULL,
    "gainTotal" DECIMAL(12,2) NOT NULL,
    "cashTotal" DECIMAL(12,2) NOT NULL,
    "pixTotal" DECIMAL(12,2) NOT NULL,
    "debitTotal" DECIMAL(12,2) NOT NULL,
    "creditTotal" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_cash_closings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reseller_sales_tenantId_createdAt_idx" ON "reseller_sales"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "reseller_sales_displayId_settlementId_idx" ON "reseller_sales"("displayId", "settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_sales_resellerId_number_key" ON "reseller_sales"("resellerId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_sales_resellerId_clientRequestId_key" ON "reseller_sales"("resellerId", "clientRequestId");

-- CreateIndex
CREATE INDEX "reseller_sale_items_saleId_idx" ON "reseller_sale_items"("saleId");

-- CreateIndex
CREATE INDEX "reseller_cash_closings_resellerId_createdAt_idx" ON "reseller_cash_closings"("resellerId", "createdAt");

-- AddForeignKey
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_closingId_fkey" FOREIGN KEY ("closingId") REFERENCES "reseller_cash_closings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "display_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sale_items" ADD CONSTRAINT "reseller_sale_items_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "reseller_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_sale_items" ADD CONSTRAINT "reseller_sale_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_cash_closings" ADD CONSTRAINT "reseller_cash_closings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_cash_closings" ADD CONSTRAINT "reseller_cash_closings_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

