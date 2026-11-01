-- Unificação de cadastros duplicados de colaborador: só acrescenta uma coluna opcional em
-- "users" e a tabela "employee_merges". Nenhum dado existente é alterado ou apagado.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mergedIntoId" TEXT;

-- CreateTable
CREATE TABLE "employee_merges" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "sourceUserIds" TEXT[],
    "moveSales" BOOLEAN NOT NULL,
    "summary" JSONB NOT NULL,
    "movedSales" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_merges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_merges_tenantId_createdAt_idx" ON "employee_merges"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_merges" ADD CONSTRAINT "employee_merges_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

