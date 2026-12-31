import { z } from "zod";
import { isValidCPF, normalizeDocument } from "./convenio";
import { blobPhotoSchema, normalizeCustomerPhone, PDV_PAYMENT_METHODS } from "./display";

export const MOBILE_CATEGORIES = ["MOTOBOY", "APP_DRIVER", "OTHER"] as const;

export const mobileResellerSchema = z.object({
  name: z.string().trim().min(5, "Informe o nome completo").max(100),
  document: z.string().trim().transform(normalizeDocument).refine(isValidCPF, "Informe um CPF válido"),
  phone: z
    .string()
    .trim()
    .transform((value, ctx) => {
      const phone = normalizeCustomerPhone(value);
      if (!phone) ctx.addIssue({ code: "custom", message: "WhatsApp com DDD, ex.: (11) 98765-4321" });
      return phone ?? "";
    }),
  addressCity: z.string().trim().min(2, "Informe a cidade onde ele roda").max(80),
  photoUrl: z.union([blobPhotoSchema, z.literal("")]).optional(),
  pixKey: z.string().trim().max(120, "Chave Pix muito longa").optional(),
  motoModel: z.string().trim().max(60, "Modelo muito longo").optional(),
  motoColor: z.string().trim().max(30, "Cor muito longa").optional(),
  /** Placa antiga (ABC1234) ou Mercosul (ABC1D23), gravada sem traço. */
  motoPlate: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase().replace(/[\s-]/g, ""))
    .refine((value) => value === "" || /^[A-Z]{3}\d[A-Z\d]\d{2}$/.test(value), "Placa inválida, ex.: ABC1D23 ou ABC-1234")
    .optional(),
  mobileCategory: z.enum(MOBILE_CATEGORIES),
  mobilePayments: z.array(z.enum(PDV_PAYMENT_METHODS)).min(1, "Marque pelo menos uma forma de pagamento"),
  status: z.enum(["ACTIVE", "SUSPENDED", "CLOSING", "INACTIVE"]),
  /** Quanto ele pode ter em mercadoria e valores a repassar, pelo repasse. Obrigatório. */
  creditLimit: z.coerce.number("Informe o limite").positive("Informe o limite de mercadoria").max(1_000_000, "Limite muito alto"),
  notes: z.string().trim().max(1000).optional(),
});
export type MobileResellerInput = z.input<typeof mobileResellerSchema>;

export const mobileShipmentSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(64),
  /** Pedido de reposição que este envio atende. */
  restockRequestId: z.string().trim().max(40).optional(),
  items: z
    .array(
      z
        .object({
          productId: z.string().min(1),
          quantity: z.number("Informe a quantidade").int("Use quantidade inteira").min(1, "Informe a quantidade").max(999),
          unitPrice: z.number("Informe o preço de venda").positive("Informe o preço de venda").max(100_000),
          transferPrice: z.number("Informe o repasse").min(0, "O repasse não pode ser negativo"),
        })
        .refine((i) => i.transferPrice <= i.unitPrice, "O repasse não pode ser maior que o preço de venda")
    )
    .min(1, "Escolha pelo menos um produto")
    .max(60, "Envie no máximo 60 produtos por vez")
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, "Produto repetido no envio"),
});
export type MobileShipmentInput = z.input<typeof mobileShipmentSchema>;

export const mobileSaleSchema = z.object({
  clientRequestId: z.string().trim().min(8).max(64),
  paymentMethod: z.enum(PDV_PAYMENT_METHODS, { message: "Escolha a forma de pagamento" }),
  /** Total que o cliente viu e pagou: se o preço mudou no meio, a venda não é gravada. */
  expectedTotal: z.number().positive().max(1_000_000),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(999) }))
    .min(1, "Escolha pelo menos um produto")
    .max(60)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, "Produto repetido na venda"),
});
export type MobileSaleInput = z.input<typeof mobileSaleSchema>;

export const mobileRestockSchema = z.object({
  notes: z.string().trim().max(300, "Escreva em até 300 letras").optional(),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(99) }))
    .min(1, "Escolha pelo menos um produto")
    .max(60),
});
export type MobileRestockInput = z.input<typeof mobileRestockSchema>;

export const mobileLossSchema = z.object({
  productId: z.string().min(1),
  type: z.enum(["LOST", "THEFT", "DAMAGED"], { message: "Escolha o que aconteceu" }),
  quantity: z.number("Informe a quantidade").int("Use quantidade inteira").min(1, "Informe a quantidade").max(999),
  /** Cobrar dele pelo repasse, ou a loja assume o prejuízo. */
  chargeReseller: z.boolean(),
  reason: z.string().trim().min(3, "Escreva o que aconteceu").max(300, "Escreva em até 300 letras"),
});
export type MobileLossInput = z.input<typeof mobileLossSchema>;

export const mobileSettlementSchema = z.object({
  /** Saldo que estava na tela: se mudou no meio, o acerto não é gravado. */
  expectedDue: z.number(),
  /** Quanto trocou de mão agora. O que faltar fica para o próximo acerto. */
  amount: z.number("Informe o valor").min(0, "Informe o valor").max(1_000_000),
  paymentMethod: z.enum(["CASH", "PIX"], { message: "Escolha dinheiro ou Pix" }),
  notes: z.string().trim().max(300).optional(),
});
export type MobileSettlementInput = z.input<typeof mobileSettlementSchema>;

export const shipmentProblemSchema = z
  .string()
  .trim()
  .min(3, "Escreva o que veio diferente")
  .max(300, "Escreva em até 300 letras");

/** Motivo de uma correção financeira: fica no histórico. */
export const reasonSchema = z.string("Escreva o motivo.").trim().min(5, "Escreva o motivo, com pelo menos 5 letras.").max(300, "Escreva em até 300 letras.");

/** NSU, autorização ou código do Pix (EndToEnd), como está no extrato da maquininha. */
export const paymentReferenceSchema = z
  .string("Informe o número do pagamento.")
  .trim()
  .transform((value) => value.replace(/\s+/g, "").toUpperCase())
  .pipe(z.string().min(4, "Número muito curto.").max(64, "Número muito longo.").regex(/^[A-Z0-9.-]+$/, "Use só letras e números."));

/** Quanto chegou de cada produto (id do produto → quantidade). */
export const receivedCountSchema = z.record(z.string().min(1), z.number().int().min(0).max(999));

export const missingResolutionSchema = z.object({
  resolution: z.enum(["STOCK", "LOSS"], { message: "Escolha o que aconteceu com a mercadoria." }),
  note: reasonSchema,
});
export type MissingResolutionInput = z.input<typeof missingResolutionSchema>;

export const SHORTAGE_REASONS = ["INVESTIGATING", "UNREGISTERED_SALE", "LOST", "THEFT", "DAMAGED"] as const;

export const stockCheckSchema = z.object({
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        found: z.number("Conte todos os produtos.").int("Use quantidade inteira.").min(0).max(9999),
        reason: z.enum(SHORTAGE_REASONS).optional(),
      })
    )
    .min(1, "A mochila está vazia.")
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, "Produto repetido na contagem."),
});
export type StockCheckInput = z.input<typeof stockCheckSchema>;
