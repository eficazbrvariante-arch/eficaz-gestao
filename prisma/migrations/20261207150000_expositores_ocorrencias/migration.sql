-- Etapa 4 — conferência e perdas (só acrescenta).
CREATE TYPE "DisplayOccurrenceType" AS ENUM ('UNREGISTERED_SALE', 'LOST', 'THEFT', 'DAMAGED', 'RETURNED');

ALTER TABLE "display_settlements"
  ADD COLUMN "lossesCharged" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "lossesAbsorbed" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN "returnedItems" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "display_occurrences" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "displayId" TEXT NOT NULL,
    "settlementId" TEXT,
    "productId" TEXT NOT NULL,
    "type" "DisplayOccurrenceType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "transferPrice" DECIMAL(10,2) NOT NULL,
    "costPrice" DECIMAL(10,2),
    "chargedToReseller" BOOLEAN NOT NULL DEFAULT false,
    "chargedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "responsible" TEXT,
    "photos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "display_occurrences_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "display_occurrences_tenantId_createdAt_idx" ON "display_occurrences"("tenantId", "createdAt");
CREATE INDEX "display_occurrences_displayId_createdAt_idx" ON "display_occurrences"("displayId", "createdAt");
CREATE INDEX "display_occurrences_settlementId_idx" ON "display_occurrences"("settlementId");

ALTER TABLE "display_occurrences" ADD CONSTRAINT "display_occurrences_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "display_occurrences" ADD CONSTRAINT "display_occurrences_displayId_fkey" FOREIGN KEY ("displayId") REFERENCES "displays"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "display_occurrences" ADD CONSTRAINT "display_occurrences_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "display_settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "display_occurrences" ADD CONSTRAINT "display_occurrences_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "display_occurrences" ADD CONSTRAINT "display_occurrences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
