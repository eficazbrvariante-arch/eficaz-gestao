import { z } from "zod";

/** Retirada ou entrada lançada à mão no Caixa dos Expositores. */
export const displayCashEntrySchema = z.object({
  type: z.enum(["IN", "OUT"]),
  amount: z
    .number({ message: "Informe o valor." })
    .positive("Informe um valor maior que zero.")
    .max(9_999_999, "Valor muito alto.")
    .multipleOf(0.01, "Use no máximo duas casas decimais."),
  description: z.string().trim().min(3, "Escreva o motivo.").max(200, "Motivo muito longo."),
});

export type DisplayCashEntryInput = z.infer<typeof displayCashEntrySchema>;
