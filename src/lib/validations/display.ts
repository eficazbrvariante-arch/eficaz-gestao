import { z } from "zod";
import { passwordSchema, usernameSchema } from "./customer-auth";

const optionalText = z.string().trim().optional().or(z.literal(""));

export const RESELLER_STATUSES = ["PROSPECT", "NEGOTIATING", "ACTIVE", "INACTIVE"] as const;
export const COMMISSION_TYPES = ["PERCENT", "FIXED"] as const;

export const resellerSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do revendedor"),
  document: optionalText,
  contactName: optionalText,
  phone: optionalText,
  email: z.string().trim().email("Informe um e-mail válido").optional().or(z.literal("")),
  addressStreet: optionalText,
  addressCity: optionalText,
  commissionPercent: z.coerce
    .number({ message: "Informe a comissão" })
    .min(0, "A comissão não pode ser negativa")
    .max(100, "A comissão não pode passar de 100%"),
  /** PERCENT usa `commissionPercent`; FIXED usa `commissionFixed` (R$ por unidade vendida). */
  commissionType: z.enum(COMMISSION_TYPES),
  commissionFixed: z.coerce
    .number({ message: "Informe a comissão em reais" })
    .min(0, "A comissão não pode ser negativa")
    .max(100000, "Valor de comissão alto demais"),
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

export const displayLoadSchema = z.object({
  productId: z.string().trim().min(1, "Escolha o produto"),
  quantity: z.coerce.number().int("Quantidade inteira").positive("Informe a quantidade"),
  unitPrice: z.coerce.number().positive("Informe o preço para este revendedor"),
  /** Grava o preço como o combinado com o revendedor do expositor, para as próximas cargas. */
  saveAsResellerPrice: z.boolean().optional(),
});

/** `price` nulo apaga o preço (volta a valer o padrão / preço da loja). */
export const resellerPriceSchema = z.object({
  productId: z.string().trim().min(1, "Escolha o produto"),
  price: z.coerce.number().positive("Informe um preço maior que zero").nullable(),
});

/**
 * Comissão de um produto (padrão ou combinada com um revendedor). `rule`
 * nula apaga — volta a valer a regra de cima (padrão do produto / geral do
 * revendedor).
 */
export const commissionRuleSchema = z.object({
  productId: z.string().trim().min(1, "Escolha o produto"),
  rule: z
    .object({
      type: z.enum(COMMISSION_TYPES),
      value: z.coerce.number().positive("Informe uma comissão maior que zero"),
    })
    .refine((r) => r.type === "FIXED" || r.value <= 100, {
      message: "A comissão não pode passar de 100%",
    })
    .nullable(),
});

/** Novo preço de um produto que já está no expositor. */
export const displayItemPriceSchema = z.object({
  productId: z.string().trim().min(1, "Escolha o produto"),
  unitPrice: z.coerce.number().positive("Informe um preço maior que zero"),
  /** Grava também como o preço combinado com o revendedor, para as próximas cargas. */
  saveAsResellerPrice: z.boolean().optional(),
});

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
    .min(1, "O expositor está vazio"),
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
