-- Etapa 3 — clientes do representante (só acrescenta).
CREATE TABLE "reseller_customers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "birthDay" INTEGER,
    "birthMonth" INTEGER,
    "instagram" TEXT,
    "acceptsWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "acceptsPromotions" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "consentText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "reseller_customers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reseller_customers_resellerId_phone_key" ON "reseller_customers"("resellerId", "phone");
CREATE INDEX "reseller_customers_tenantId_idx" ON "reseller_customers"("tenantId");
CREATE INDEX "reseller_customers_resellerId_birthMonth_birthDay_idx" ON "reseller_customers"("resellerId", "birthMonth", "birthDay");

ALTER TABLE "reseller_customers" ADD CONSTRAINT "reseller_customers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reseller_customers" ADD CONSTRAINT "reseller_customers_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "reseller_sales" ADD COLUMN "customerId" TEXT;
CREATE INDEX "reseller_sales_customerId_idx" ON "reseller_sales"("customerId");
ALTER TABLE "reseller_sales" ADD CONSTRAINT "reseller_sales_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "reseller_customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
