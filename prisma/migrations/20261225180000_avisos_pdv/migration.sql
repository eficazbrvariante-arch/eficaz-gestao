-- Avisos do PDV para o Administrador. Tabela nova: nada muda nas existentes.
-- CreateTable
CREATE TABLE "pdv_notices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "sentById" TEXT NOT NULL,
    "sentByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    "readByName" TEXT,

    CONSTRAINT "pdv_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pdv_notices_tenantId_createdAt_idx" ON "pdv_notices"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "pdv_notices_tenantId_readAt_createdAt_idx" ON "pdv_notices"("tenantId", "readAt", "createdAt");

-- AddForeignKey
ALTER TABLE "pdv_notices" ADD CONSTRAINT "pdv_notices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

