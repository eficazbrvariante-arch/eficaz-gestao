import { z } from "zod";
import { identityPhotoSchema } from "@/lib/identity-photo";

export const saleItemSchema = z.object({
  productId: z.string().trim().min(1),
  variantId: z.string().trim().optional().or(z.literal("")),
  quantity: z.coerce.number().int().positive("Quantidade deve ser maior que zero"),
  /** Desconto concedido só neste item (R$), não na nota inteira. */
  discount: z.coerce.number().min(0).default(0),
});

export const salePaymentSchema = z.object({
  method: z.enum(["CASH", "PIX", "DEBIT", "CREDIT", "STORE_CREDIT", "FIADO", "CREDITO_EFICAZ"]),
  amount: z.coerce.number().positive(),
});

export const createSaleSchema = z.object({
  customerId: z.string().trim().optional().or(z.literal("")),
  /** Quem realizou a venda — sempre exigido, nunca inferido do usuário logado
   *  (que pode ser só quem opera o caixa). Revalidado no servidor contra o
   *  banco antes de gravar (ver `isSellerAssignable`). */
  sellerId: z.string().trim().min(1, "Selecione o vendedor"),
  /** Auxiliar opcional da venda (estrutura para comissão dividida no futuro). */
  assistantSellerId: z.string().trim().optional().or(z.literal("")),
  items: z.array(saleItemSchema).min(1, "Adicione pelo menos um produto"),
  /** Sem mínimo aqui — uma venda que fecha em R$0 (ex.: troca 100% grátis da
   *  Proteção Eficaz) não tem forma de pagamento nenhuma pra informar. A
   *  exigência de pelo menos uma forma quando o total é maior que zero fica
   *  em `createSale`, que é quem conhece o total (calculado a partir dos
   *  itens, nunca confiado do cliente). */
  payments: z.array(salePaymentSchema),
  /** Quanto o cliente entregou em dinheiro (para cálculo do troco). */
  cashReceived: z.coerce.number().min(0).optional(),
  /** Data prevista de pagamento do fiado — exigida só quando há pagamento
   *  com method "FIADO" (checado em `createSale`, não aqui: o valor mínimo
   *  válido depende de haver ou não parcela em fiado). `YYYY-MM-DD`. */
  fiadoDueDate: z.string().trim().optional().or(z.literal("")),
  /** PIN de 4 dígitos do cliente — exigido só quando há pagamento com method
   *  "CREDITO_EFICAZ" (checado em `createSale`). Nunca substitui a checagem
   *  de saldo/bloqueio, só autoriza o uso. */
  creditoEficazPin: z.string().trim().optional().or(z.literal("")),
  /** Percentual de acréscimo do Crédito Eficaz que o PDV MOSTROU ao cliente —
   *  conferido com o vigente em `createSale` (nunca usado pra calcular). */
  creditoEficazSurchargePercent: z.coerce.number().min(0).max(100).optional(),
  notes: z.string().trim().optional().or(z.literal("")),
  /** Colaborador de Convênio Corporativo já validado no PDV (ver
   *  `validateConvenioCredentialAction`) — revalidado de novo aqui dentro de
   *  `createSale`, nunca aceito só porque o cliente diz que já validou. */
  convenioMemberId: z.string().trim().optional().or(z.literal("")),
  /** Cliente abriu mão do desconto de película pra ganhar a Proteção Eficaz
   *  (ver `Sale.protecaoEficazOptedIn`) — marcado manualmente pelo vendedor,
   *  só aparece no PDV quando o carrinho já tem capinha + película juntas. */
  protecaoEficazOptedIn: z.boolean().optional(),
  /** Número da venda original de uma Proteção Eficaz aprovada, quando o
   *  vendedor está processando a troca gratuita da película — revalidado
   *  em `createSale` (nunca confia só na checagem prévia do PDV). */
  protecaoEficazRedemptionSaleNumber: z.coerce.number().int().positive().optional(),
});

export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const cancelSaleSchema = z.object({
  reason: z.string().trim().min(3, "Descreva o motivo do cancelamento"),
  /** Só é obrigatório quando a venda ainda não tem cliente vinculado e não é
   *  um cancelamento administrativo sem crédito (`skipCredit`). */
  customerId: z.string().trim().optional().or(z.literal("")),
  /** Cancelamento administrativo (só ADMIN, checado na action): não gera
   *  crédito de loja pra ninguém — pra quando a venda não deveria ter
   *  existido. */
  skipCredit: z.boolean().optional(),
});
export type CancelSaleInput = z.infer<typeof cancelSaleSchema>;
export type CancelSaleFormValues = z.input<typeof cancelSaleSchema>;

export const restoreSaleSchema = z.object({
  payWith: z.enum(["ORIGINAL", "STORE_CREDIT"]),
  reason: z.string().trim().min(3, "Descreva o motivo").max(200, "Máximo de 200 caracteres"),
});
export type RestoreSaleInput = z.infer<typeof restoreSaleSchema>;

export const editSaleItemSchema = z.object({
  itemId: z.string().trim().min(1),
  unitPrice: z.coerce.number().min(0, "Preço não pode ser negativo"),
  discount: z.coerce.number().min(0, "Desconto não pode ser negativo").default(0),
});
export const editSalePaymentAmountSchema = z.object({
  paymentId: z.string().trim().min(1),
  amount: z.coerce.number().min(0, "Valor do pagamento não pode ser negativo"),
});
export const editSaleSchema = z.object({
  edits: z.array(editSaleItemSchema).min(1, "Corrija ao menos um item"),
  /** Só quando a correção muda o total — novo valor de cada pagamento (ver `editSaleItems`). */
  paymentAmounts: z.array(editSalePaymentAmountSchema).default([]),
});
export type EditSaleInput = z.infer<typeof editSaleSchema>;

/** Só as formas sem efeito colateral no cadastro do cliente — crédito de
 *  loja, fiado e Crédito Eficaz ficam de fora (ver `editSalePaymentMethods`). */
export const editableSalePaymentMethodSchema = z.enum(["CASH", "PIX", "DEBIT", "CREDIT"]);
export const editSalePaymentSchema = z.object({
  paymentId: z.string().trim().min(1),
  method: editableSalePaymentMethodSchema,
});
export const editSalePaymentsSchema = z.object({
  edits: z.array(editSalePaymentSchema).min(1, "Corrija ao menos uma forma de pagamento"),
});
export type EditSalePaymentsInput = z.infer<typeof editSalePaymentsSchema>;

/** Edição no caixa aberto, por quem vende (ver `reviseSale`). */
export const reviseSaleSchema = z.object({
  /** Quem está fazendo a troca: nem sempre é quem vendeu nem o login aberto. */
  editorId: z.string().trim().min(1, "Escolha quem está fazendo a troca."),
  swaps: z
    .array(
      z.object({
        itemId: z.string().trim().min(1),
        productId: z.string().trim().min(1),
        variantId: z.string().trim().min(1).nullable(),
      })
    )
    .max(100),
  payments: z
    .array(
      z.object({
        method: editableSalePaymentMethodSchema,
        amount: z.number().positive("O valor de cada pagamento precisa ser maior que zero."),
      })
    )
    .min(1, "Informe a forma de pagamento.")
    .max(10),
  /** `data:image/jpeg;base64,…` tirada na hora de salvar. */
  photo: identityPhotoSchema,
});
export type ReviseSaleInput = z.infer<typeof reviseSaleSchema>;

export const findSaleByNumberSchema = z.object({
  number: z.coerce.number().int().positive("Informe um número de cupom válido"),
});
export type FindSaleByNumberInput = z.infer<typeof findSaleByNumberSchema>;

export const reportSaleItemDefectSchema = z.object({
  saleItemId: z.string().trim().min(1, "Selecione o item com defeito"),
  quantity: z.coerce.number().int().positive("Informe a quantidade com defeito"),
  reason: z.string().trim().min(3, "Descreva o motivo do defeito"),
  photoUrls: z.array(z.string().trim().min(1)).min(1, "Adicione ao menos uma foto do defeito"),
  /** Só é obrigatório quando a venda ainda não tem cliente vinculado. */
  customerId: z.string().trim().optional().or(z.literal("")),
});
export type ReportSaleItemDefectInput = z.infer<typeof reportSaleItemDefectSchema>;
export type ReportSaleItemDefectFormValues = z.input<typeof reportSaleItemDefectSchema>;
