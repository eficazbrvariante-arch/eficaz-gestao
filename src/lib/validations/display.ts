import { z } from "zod";
import { passwordSchema, usernameSchema } from "./customer-auth";

const optionalText = z.string().trim().optional().or(z.literal(""));

export const RESELLER_STATUSES = ["PROSPECT", "NEGOTIATING", "ACTIVE", "INACTIVE"] as const;

export const resellerSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do revendedor"),
  document: optionalText,
  contactName: optionalText,
  phone: optionalText,
  email: z.string().trim().email("Informe um e-mail válido").optional().or(z.literal("")),
  addressStreet: optionalText,
  addressCity: optionalText,
  status: z.enum(RESELLER_STATUSES),
  notes: optionalText,
});
export type ResellerInput = z.input<typeof resellerSchema>;

export const displaySchema = z.object({
  code: z.string().trim().min(1, "Informe o código do expositor").max(20),
  name: optionalText,
  resellerId: optionalText,
  location: optionalText,
  notes: optionalText,
});
export type DisplayInput = z.input<typeof displaySchema>;

const transferField = z.coerce.number().min(0, "O repasse não pode ser negativo");
const transferNotAbovePrice = {
  message: "O repasse não pode ser maior que o preço de venda",
  path: ["transferPrice"],
};

export const displayLoadSchema = z
  .object({
    productId: z.string().trim().min(1, "Escolha o produto"),
    quantity: z.coerce.number().int("Quantidade inteira").positive("Informe a quantidade"),
    /** Preço de venda ao consumidor no expositor. */
    unitPrice: z.coerce.number().positive("Informe o preço de venda"),
    /** Repasse à loja por unidade vendida. */
    transferPrice: transferField,
    /** Grava preço e repasse como os combinados com o revendedor, para as próximas cargas. */
    saveAsResellerPrice: z.boolean().optional(),
  })
  .refine((d) => d.transferPrice <= d.unitPrice, transferNotAbovePrice);

/**
 * Preço de venda e/ou repasse de um produto na tabela (padrão ou de um
 * revendedor). Campo ausente = não mexe; nulo = apaga (volta a valer o de
 * cima: padrão / preço da loja).
 */
export const resellerPriceSchema = z.object({
  productId: z.string().trim().min(1, "Escolha o produto"),
  price: z.coerce.number().positive("Informe um preço maior que zero").nullable().optional(),
  transferPrice: transferField.nullable().optional(),
});

/** Novo preço de um produto que já está no expositor. */
export const displayItemPriceSchema = z
  .object({
    productId: z.string().trim().min(1, "Escolha o produto"),
    unitPrice: z.coerce.number().positive("Informe um preço maior que zero"),
    transferPrice: transferField,
    /** Grava também como os valores combinados com o revendedor, para as próximas cargas. */
    saveAsResellerPrice: z.boolean().optional(),
  })
  .refine((d) => d.transferPrice <= d.unitPrice, transferNotAbovePrice);

export const displayReturnSchema = z.object({
  productId: z.string().trim().min(1),
  quantity: z.coerce.number().int().positive("Informe a quantidade"),
});

export const SETTLEMENT_PAYMENT_METHODS = ["CASH", "PIX", "DEBIT", "CREDIT"] as const;

export const displaySettlementSchema = z.object({
  /** Contagem na visita: quanto de cada produto ainda está no expositor. */
  counts: z
    .array(
      z.object({
        productId: z.string().min(1),
        remaining: z.coerce.number().int().min(0, "Contagem não pode ser negativa"),
      })
    )
    // Vazio é válido: o expositor pode ter zerado só com vendas do PDV do portal.
    .max(500),
  /** Vazio = fica "a receber". */
  paymentMethod: z.enum(SETTLEMENT_PAYMENT_METHODS).optional().or(z.literal("")),
  notes: optionalText,
});
export type DisplaySettlementInput = z.input<typeof displaySettlementSchema>;

export const settlementPaymentSchema = z.object({
  paymentMethod: z.enum(SETTLEMENT_PAYMENT_METHODS),
});

export const portalAccessSchema = z.object({
  username: usernameSchema,
  /** Vazio mantém a senha atual. */
  password: z.union([passwordSchema, z.literal("")]).optional(),
  enabled: z.boolean(),
});
export type PortalAccessInput = z.input<typeof portalAccessSchema>;

export const restockItemsSchema = z.object({
  displayId: z.string().trim().optional().or(z.literal("")),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(999) }))
    .min(1, "Escolha pelo menos um produto")
    .max(100),
});

// ---------------------------------------------------------------- Portal: PDV e administrativo

export const PDV_PAYMENT_METHODS = ["PIX", "CASH", "DEBIT", "CREDIT"] as const;

/** Desconto em R$ (sobre o valor) ou % — ver `applyDiscounts` em `transfer.ts`. */
export const discountSchema = z
  .object({
    type: z.enum(["AMOUNT", "PERCENT"]),
    value: z.coerce.number().min(0, "Desconto inválido").max(100000, "Desconto inválido"),
  })
  .refine((d) => d.type !== "PERCENT" || d.value <= 100, { message: "O desconto não pode passar de 100%" });

export const resellerSaleSchema = z.object({
  displayId: z.string().trim().min(1, "Escolha o expositor"),
  /** Gerado no navegador a cada carrinho — o mesmo envio repetido não vira duas vendas. */
  clientRequestId: z.string().trim().min(8).max(64),
  paymentMethod: z.enum(PDV_PAYMENT_METHODS, { message: "Escolha a forma de pagamento" }),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.coerce.number().int().min(1).max(999),
        discount: discountSchema.nullish(),
      })
    )
    .min(1, "O carrinho está vazio")
    .max(100),
  /** Desconto no total da venda (rateado entre os itens). */
  saleDiscount: discountSchema.nullish(),
  /** PIN do administrativo — exigido só quando algum item fica abaixo do repasse (inclui brinde). */
  pin: z.string().trim().max(6).optional(),
  /** Cliente do representante (opcional). */
  customerId: z.string().trim().max(40).nullish(),
});
export type ResellerSaleInput = z.input<typeof resellerSaleSchema>;

export const pinSchema = z.string().trim().regex(/^[0-9]{4,6}$/,"O PIN deve ter de 4 a 6 números");
