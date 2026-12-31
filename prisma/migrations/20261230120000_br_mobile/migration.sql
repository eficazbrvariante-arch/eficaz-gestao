-- CreateEnum
CREATE TYPE "ResellerChannel" AS ENUM ('DISPLAY', 'MOBILE');

-- CreateEnum
CREATE TYPE "MobileCategory" AS ENUM ('MOTOBOY', 'APP_DRIVER', 'OTHER');

-- CreateEnum
CREATE TYPE "MobileShipmentStatus" AS ENUM ('PENDING', 'RECEIVED', 'PROBLEM', 'CANCELED');

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "mobileCatalog" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "resellers" ADD COLUMN     "channel" "ResellerChannel" NOT NULL DEFAULT 'DISPLAY',
ADD COLUMN     "mobileCategory" "MobileCategory",
ADD COLUMN     "mobileCode" TEXT,
ADD COLUMN     "photoUrl" TEXT,
ADD COLUMN     "pixKey" TEXT;

-- AlterTable
ALTER TABLE "displays" ADD COLUMN     "channel" "ResellerChannel" NOT NULL DEFAULT 'DISPLAY';

-- AlterTable: caixa dos expositores e caixa dos motoboys separados
ALTER TABLE "display_cash_entries" ADD COLUMN     "channel" "ResellerChannel" NOT NULL DEFAULT 'DISPLAY';

-- DropIndex / CreateIndex
DROP INDEX "display_cash_entries_tenantId_createdAt_idx";
CREATE INDEX "display_cash_entries_tenantId_channel_createdAt_idx" ON "display_cash_entries"("tenantId", "channel", "createdAt");

-- CreateTable
CREATE TABLE "mobile_shipments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "status" "MobileShipmentStatus" NOT NULL DEFAULT 'PENDING',
    "clientRequestId" TEXT NOT NULL,
    "problemNote" TEXT,
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "canceledByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3),
    "problemAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),

    CONSTRAINT "mobile_shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobile_shipment_items" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "transferPrice" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "mobile_shipment_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mobile_shipments_tenantId_status_idx" ON "mobile_shipments"("tenantId", "status");

-- CreateIndex
CREATE INDEX "mobile_shipments_resellerId_createdAt_idx" ON "mobile_shipments"("resellerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_shipments_tenantId_clientRequestId_key" ON "mobile_shipments"("tenantId", "clientRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_shipment_items_shipmentId_productId_key" ON "mobile_shipment_items"("shipmentId", "productId");

-- CreateIndex
CREATE INDEX "resellers_tenantId_channel_idx" ON "resellers"("tenantId", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "resellers_tenantId_mobileCode_key" ON "resellers"("tenantId", "mobileCode");

-- AddForeignKey
ALTER TABLE "mobile_shipments" ADD CONSTRAINT "mobile_shipments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_shipments" ADD CONSTRAINT "mobile_shipments_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_shipments" ADD CONSTRAINT "mobile_shipments_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_shipment_items" ADD CONSTRAINT "mobile_shipment_items_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "mobile_shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_shipment_items" ADD CONSTRAINT "mobile_shipment_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

