-- Foto de quem mandou o aviso do PDV. Só acrescenta; avisos antigos continuam sem foto.
-- AlterTable
ALTER TABLE "pdv_notices" ADD COLUMN "cameraFailed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "pdv_notice_photos" (
    "noticeId" TEXT NOT NULL,
    "photo" BYTEA NOT NULL,

    CONSTRAINT "pdv_notice_photos_pkey" PRIMARY KEY ("noticeId")
);

-- AddForeignKey
ALTER TABLE "pdv_notice_photos" ADD CONSTRAINT "pdv_notice_photos_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "pdv_notices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
