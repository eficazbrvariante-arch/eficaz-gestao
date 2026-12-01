-- Tabelas de preço dos revendedores (padrão e por revendedor): só cria tabelas novas.
-- CreateTable
CREATE TABLE "reseller_default_prices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reseller_default_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reseller_product_prices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reseller_product_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reseller_default_prices_tenantId_idx" ON "reseller_default_prices"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_default_prices_productId_key" ON "reseller_default_prices"("productId");

-- CreateIndex
CREATE INDEX "reseller_product_prices_tenantId_idx" ON "reseller_product_prices"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_product_prices_resellerId_productId_key" ON "reseller_product_prices"("resellerId", "productId");

-- AddForeignKey
ALTER TABLE "reseller_default_prices" ADD CONSTRAINT "reseller_default_prices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_default_prices" ADD CONSTRAINT "reseller_default_prices_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_prices" ADD CONSTRAINT "reseller_product_prices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_prices" ADD CONSTRAINT "reseller_product_prices_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reseller_product_prices" ADD CONSTRAINT "reseller_product_prices_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

