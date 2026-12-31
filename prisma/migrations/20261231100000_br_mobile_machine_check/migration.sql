-- Conferência do Pix e do cartão das vendas do BR Mobile na maquininha. Só acrescenta.
ALTER TABLE "reseller_sales" ADD COLUMN "machineCheckedAt" TIMESTAMP(3),
ADD COLUMN "machineCheckedByName" TEXT,
ADD COLUMN "machineMissing" BOOLEAN NOT NULL DEFAULT false;
