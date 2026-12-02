-- Comissão do revendedor em % ou R$ fixo por unidade, geral e por produto.
-- Só acrescenta: colunas opcionais/com padrão e tabelas novas. Nada existente é alterado ou apagado.

-- AlterTable
ALTER TABLE "resellers" ADD COLUMN     "commissionFixed" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "commissionType" "CommissionType" NOT NULL DEFAULT 'PERCENT';

-- AlterTable
ALTER TABLE "display_movements" ADD COLUMN     "commissionAmount" DECIMAL(12,2),
ADD COLUMN     "commissionType" "CommissionType",
ADD COLUMN     "commissionValue" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "reseller_default_commissions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" "CommissionType" NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reseller_default_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reseller_product_commissions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" "CommissionType" NOT NULL,
    "value" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reseller_product_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reseller_default_commissions_tenantId_idx" ON "reseller_default_commissions"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_default_commissions_productId_key" ON "reseller_default_commissions"("productId");

-- CreateIndex
CREATE INDEX "reseller_product_commissions_tenantId_idx" ON "reseller_product_commissions"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_product_commissions_resellerId_productId_key" ON "reseller_product_commissions"("resellerId", "productId");

-- AddForeignKey
ALTER TABLE "reseller_default_commissions" ADD CONSTRAINT "reseller_default_commissions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_default_commissions" ADD CONSTRAINT "reseller_default_commissions_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_commissions" ADD CONSTRAINT "reseller_product_commissions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_commissions" ADD CONSTRAINT "reseller_product_commissions_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_commissions" ADD CONSTRAINT "reseller_product_commissions_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
