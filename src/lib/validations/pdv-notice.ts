import { z } from "zod";

export const PDV_NOTICE_MAX_LENGTH = 500;

export const pdvNoticeSchema = z.object({
  authorId: z.string().min(1, "Escolha quem está mandando o aviso."),
  message: z
    .string()
    .trim()
    .min(3, "Escreva o aviso.")
    .max(PDV_NOTICE_MAX_LENGTH, `O aviso pode ter até ${PDV_NOTICE_MAX_LENGTH} letras.`),
});
export type PdvNoticeInput = z.infer<typeof pdvNoticeSchema>;
