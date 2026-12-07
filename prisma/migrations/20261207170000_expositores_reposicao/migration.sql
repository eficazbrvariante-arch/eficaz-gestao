-- Etapa 6 — reposição inteligente (só acrescenta).
ALTER TYPE "RestockRequestStatus" ADD VALUE IF NOT EXISTS 'PARTIAL';

ALTER TABLE "display_items" ADD COLUMN "minQuantity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "restock_request_items" ADD COLUMN "fulfilledQuantity" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "display_movements" ADD COLUMN "restockRequestId" TEXT;
CREATE INDEX "display_movements_restockRequestId_idx" ON "display_movements"("restockRequestId");
ALTER TABLE "display_movements" ADD CONSTRAINT "display_movements_restockRequestId_fkey" FOREIGN KEY ("restockRequestId") REFERENCES "restock_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Pedidos já atendidos: considera tudo como carregado (histórico coerente).
UPDATE "restock_request_items" i SET "fulfilledQuantity" = i."quantity"
FROM "restock_requests" r WHERE r."id" = i."requestId" AND r."status" = 'DONE';
