-- Portal do Representante: colunas opcionais em "resellers" (tabela nova, criada hoje) e
-- tabelas novas de sessão, tentativas de login e pedidos de reposição. Nada é apagado.
-- CreateEnum
CREATE TYPE "RestockRequestStatus" AS ENUM ('OPEN', 'DONE', 'CANCELED');

-- AlterTable
ALTER TABLE "resellers" ADD COLUMN     "portalEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "portalLastLoginAt" TIMESTAMP(3),
ADD COLUMN     "portalPasswordHash" TEXT,
ADD COLUMN     "portalUsername" TEXT;

-- CreateTable
CREATE TABLE "reseller_sessions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "reseller_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reseller_login_attempts" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reseller_login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restock_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "resellerId" TEXT NOT NULL,
    "displayId" TEXT,
    "status" "RestockRequestStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handledAt" TIMESTAMP(3),
    "handledById" TEXT,

    CONSTRAINT "restock_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "restock_request_items" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "restock_request_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reseller_sessions_tokenHash_key" ON "reseller_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "reseller_sessions_resellerId_idx" ON "reseller_sessions"("resellerId");

-- CreateIndex
CREATE INDEX "reseller_sessions_expiresAt_idx" ON "reseller_sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "reseller_login_attempts_username_createdAt_idx" ON "reseller_login_attempts"("username", "createdAt");

-- CreateIndex
CREATE INDEX "reseller_login_attempts_ipAddress_createdAt_idx" ON "reseller_login_attempts"("ipAddress", "createdAt");

-- CreateIndex
CREATE INDEX "restock_requests_tenantId_status_createdAt_idx" ON "restock_requests"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "restock_requests_resellerId_createdAt_idx" ON "restock_requests"("resellerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "resellers_portalUsername_key" ON "resellers"("portalUsername");

-- AddForeignKey
ALTER TABLE "reseller_sessions" ADD CONSTRAINT "reseller_sessions_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_requests" ADD CONSTRAINT "restock_requests_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_requests" ADD CONSTRAINT "restock_requests_resellerId_fkey" FOREIGN KEY ("resellerId") REFERENCES "resellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_requests" ADD CONSTRAINT "restock_requests_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_requests" ADD CONSTRAINT "restock_requests_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_request_items" ADD CONSTRAINT "restock_request_items_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "restock_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "restock_request_items" ADD CONSTRAINT "restock_request_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

