-- Expositores em consignação: só cria tabelas e tipos novos. Nenhuma tabela
-- existente é alterada e nenhum dado é apagado.
-- CreateEnum
CREATE TYPE "ResellerStatus" AS ENUM ('PROSPECT', 'NEGOTIATING', 'ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "DisplayStatus" AS ENUM ('AVAILABLE', 'INSTALLED', 'RETIRED');

-- CreateEnum
CREATE TYPE "DisplayMovementType" AS ENUM ('LOAD', 'RETURN', 'SOLD');

-- CreateTable
CREATE TABLE "resellers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "document" TEXT,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "addressStreet" TEXT,
    "addressCity" TEXT,
    "commissionPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "status" "ResellerStatus" NOT NULL DEFAULT 'PROSPECT',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resellers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "displays" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT,
    "resellerId" TEXT,
    "status" "DisplayStatus" NOT NULL DEFAULT 'AVAILABLE',
    "location" TEXT,
    "installedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "displays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "display_items" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "display_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "display_movements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "type" "DisplayMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "settlementId" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "display_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "display_settlements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "resellerId" TEXT,
    "grossAmount" DECIMAL(12,2) NOT NULL,
    "commissionPercent" DECIMAL(5,2) NOT NULL,
    "commissionAmount" DECIMAL(12,2) NOT NULL,
    "netAmount" DECIMAL(12,2) NOT NULL,
    "itemsSold" INTEGER NOT NULL,
    "paymentMethod" "PaymentMethod",
    "paidAt" TIMESTAMP(3),
    "cashMovementId" TEXT,
    "notes" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "display_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "resellers_tenantId_status_idx" ON "resellers"("tenantId", "status");

-- CreateIndex
CREATE INDEX "displays_tenantId_status_idx" ON "displays"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "displays_tenantId_code_key" ON "displays"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "display_items_displayId_productId_key" ON "display_items"("displayId", "productId");

-- CreateIndex
CREATE INDEX "display_movements_tenantId_createdAt_idx" ON "display_movements"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "display_movements_displayId_createdAt_idx" ON "display_movements"("displayId", "createdAt");

-- CreateIndex
CREATE INDEX "display_settlements_tenantId_createdAt_idx" ON "display_settlements"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "display_settlements_displayId_createdAt_idx" ON "display_settlements"("displayId", "createdAt");

-- AddForeignKey
ALTER TABLE "resellers" ADD CONSTRAINT "resellers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "displays" ADD CONSTRAINT "displays_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "displays" ADD CONSTRAINT "displays_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_items" ADD CONSTRAINT "display_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_items" ADD CONSTRAINT "display_items_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_items" ADD CONSTRAINT "display_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "display_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_settlements" ADD CONSTRAINT "display_settlements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_settlements" ADD CONSTRAINT "display_settlements_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_settlements" ADD CONSTRAINT "display_settlements_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "display_settlements" ADD CONSTRAINT "display_settlements_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

