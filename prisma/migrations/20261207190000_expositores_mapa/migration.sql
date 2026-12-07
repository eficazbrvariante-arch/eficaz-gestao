-- Etapa 8: endereço completo e localização do ponto no mapa. Só acrescenta.
ALTER TABLE "resellers" ADD COLUMN "addressNumber" TEXT;
ALTER TABLE "resellers" ADD COLUMN "addressState" TEXT;
ALTER TABLE "resellers" ADD COLUMN "latitude" DOUBLE PRECISION;
ALTER TABLE "resellers" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "resellers" ADD COLUMN "geocodedAt" TIMESTAMP(3);
