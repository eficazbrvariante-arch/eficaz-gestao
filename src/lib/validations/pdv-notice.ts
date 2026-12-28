import { z } from "zod";
import { identityPhotoSchema } from "@/lib/identity-photo";

export const PDV_NOTICE_MAX_LENGTH = 500;

export const pdvNoticeSchema = z.object({
  authorId: z.string().min(1, "Escolha quem está mandando o aviso."),
  message: z
    .string()
    .trim()
    .min(3, "Escreva o aviso.")
    .max(PDV_NOTICE_MAX_LENGTH, `O aviso pode ter até ${PDV_NOTICE_MAX_LENGTH} letras.`),
  /** Foto de quem está mandando. `null` = a câmera não abriu. */
  photo: identityPhotoSchema.default(null),
});
/** Mensagem do PDV do expositor: quem manda é o próprio login do portal. */
export const resellerNoticeSchema = z.object({
  message: z
    .string()
    .trim()
    .min(3, "Escreva a mensagem.")
    .max(PDV_NOTICE_MAX_LENGTH, `A mensagem pode ter até ${PDV_NOTICE_MAX_LENGTH} letras.`),
});
export const pdvNoticeReplySchema = z.object({
  noticeId: z.string().min(1, "Aviso não encontrado."),
  reply: z
    .string()
    .trim()
    .min(2, "Escreva a resposta.")
    .max(PDV_NOTICE_MAX_LENGTH, `A resposta pode ter até ${PDV_NOTICE_MAX_LENGTH} letras.`),
});
export type PdvNoticeReplyInput = z.infer<typeof pdvNoticeReplySchema>;

export type PdvNoticeInput = z.infer<typeof pdvNoticeSchema>;
