-- Moto do motoboy (só acrescenta campos opcionais)
ALTER TABLE "resellers" ADD COLUMN     "motoColor" TEXT,
ADD COLUMN     "motoModel" TEXT,
ADD COLUMN     "motoPlate" TEXT;
