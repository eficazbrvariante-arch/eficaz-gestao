-- Operação Blindagem. Só acrescenta: nenhuma coluna, tabela ou valor existente é alterado.
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ResellerStatus" ADD VALUE 'SUSPENDED';
ALTER TYPE "ResellerStatus" ADD VALUE 'CLOSING';

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "machineFeeCredit" DECIMAL(5,2),
ADD COLUMN     "machineFeeDebit" DECIMAL(5,2),
ADD COLUMN     "machineFeePix" DECIMAL(5,2);

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "after" JSONB,
ADD COLUMN     "before" JSONB,
ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "display_settlements" ADD COLUMN     "undoReason" TEXT,
ADD COLUMN     "undoneAt" TIMESTAMP(3),
ADD COLUMN     "undoneByName" TEXT;

-- AlterTable
ALTER TABLE "reseller_sales" ADD COLUMN     "originalPaymentMethod" "PaymentMethod",
ADD COLUMN     "paymentChangeReason" TEXT,
ADD COLUMN     "paymentChangedAt" TIMESTAMP(3),
ADD COLUMN     "paymentChangedByName" TEXT,
ADD COLUMN     "paymentReference" TEXT;

-- AlterTable
ALTER TABLE "mobile_shipments" ADD COLUMN     "missingNote" TEXT,
ADD COLUMN     "missingResolution" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedByName" TEXT;

-- AlterTable
ALTER TABLE "mobile_shipment_items" ADD COLUMN     "receivedQuantity" INTEGER;

-- CreateTable
CREATE TABLE "operation_keys" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_disputes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "resolution" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "resolvedByName" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_adjustments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "saleId" TEXT,
    "settlementId" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_checks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_check_items" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "expected" INTEGER NOT NULL,
    "found" INTEGER NOT NULL,
    "costPrice" DECIMAL(10,2) NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "classification" TEXT,

    CONSTRAINT "stock_check_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operation_keys_tenantId_key_key" ON "operation_keys"("tenantId", "key");

-- CreateIndex
CREATE INDEX "sale_disputes_tenantId_resolvedAt_idx" ON "sale_disputes"("tenantId", "resolvedAt");

-- CreateIndex
CREATE INDEX "sale_disputes_saleId_idx" ON "sale_disputes"("saleId");

-- CreateIndex
CREATE INDEX "partner_adjustments_resellerId_settlementId_idx" ON "partner_adjustments"("resellerId", "settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "partner_adjustments_saleId_key" ON "partner_adjustments"("saleId");

-- CreateIndex
CREATE INDEX "stock_checks_resellerId_createdAt_idx" ON "stock_checks"("resellerId", "createdAt");

-- CreateIndex
CREATE INDEX "stock_check_items_checkId_idx" ON "stock_check_items"("checkId");

-- CreateIndex
CREATE INDEX "display_settlements_resellerId_createdAt_idx" ON "display_settlements"("resellerId", "createdAt");

-- CreateIndex
CREATE INDEX "reseller_sales_resellerId_settlementId_idx" ON "reseller_sales"("resellerId", "settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "reseller_sales_tenantId_paymentReference_key" ON "reseller_sales"("tenantId", "paymentReference");

-- AddForeignKey
ALTER TABLE "operation_keys" ADD CONSTRAINT "operation_keys_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_disputes" ADD CONSTRAINT "sale_disputes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_disputes" ADD CONSTRAINT "sale_disputes_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "reseller_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_adjustments" ADD CONSTRAINT "partner_adjustments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_adjustments" ADD CONSTRAINT "partner_adjustments_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_adjustments" ADD CONSTRAINT "partner_adjustments_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "reseller_sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_adjustments" ADD CONSTRAINT "partner_adjustments_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "display_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_checks" ADD CONSTRAINT "stock_checks_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_checks" ADD CONSTRAINT "stock_checks_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_check_items" ADD CONSTRAINT "stock_check_items_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "stock_checks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

