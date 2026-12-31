import { z } from "zod";
import { passwordSchema, usernameSchema } from "./customer-auth";

const optionalText = z.string().trim().optional().or(z.literal(""));

export const RESELLER_STATUSES = ["PROSPECT", "NEGOTIATING", "ACTIVE", "SUSPENDED", "CLOSING", "INACTIVE"] as const;

export const resellerSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do revendedor"),
  document: optionalText,
  contactName: optionalText,
  phone: optionalText,
  email: z.string().trim().email("Informe um e-mail válido").optional().or(z.literal("")),
  addressStreet: optionalText,
  addressNumber: z.string().trim().max(20).optional().or(z.literal("")),
  addressCity: optionalText,
  addressState: z
    .string()
    .trim()
    .max(2, "Use a sigla do estado (ex.: SP)")
    .optional()
    .or(z.literal("")),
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
  /** Custo do expositor em texto ("350,00"); só gravado para quem pode ver custo. */
  acquisitionCost: optionalText,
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
    /** Admin confirma a carga mesmo com o revendedor bloqueado (inadimplência/limite). */
    overrideBlock: z.boolean().optional(),
    /** Pedido de reposição que esta carga atende (parcial ou total). */
    restockRequestId: z.string().trim().max(40).optional(),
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

/** Foto (ocorrência, motoboy): só arquivos enviados ao storage do Vercel Blob do sistema. */
export const blobPhotoSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
      } catch {
        return false;
      }
    },
    { message: "Foto inválida" }
  );

export const displayOccurrenceSchema = z
  .object({
    productId: z.string().min(1),
    type: z.enum(["UNREGISTERED_SALE", "LOST", "THEFT", "DAMAGED", "RETURNED"]),
    quantity: z.coerce.number().int().min(0).max(9999),
    /** Só em extravio, furto e dano: cobrar do representante (pelo repasse) ou absorver. */
    chargeReseller: z.boolean().default(false),
    reason: z.string().trim().max(300).optional().or(z.literal("")),
    responsible: z.string().trim().max(80).optional().or(z.literal("")),
    photos: z.array(blobPhotoSchema).max(5).default([]),
  })
  .refine((o) => o.quantity === 0 || !["LOST", "THEFT", "DAMAGED"].includes(o.type) || (o.reason ?? "").length >= 3, {
    message: "Explique o motivo de cada perda (extravio, furto ou dano)",
  });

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
  /**
   * O que explica a falta de cada produto. Falta não explicada vira "venda
   * não registrada" (ver `allocateMissing`).
   */
  occurrences: z.array(displayOccurrenceSchema).max(500).optional(),
  /** Vazio = fica "a receber". */
  paymentMethod: z.enum(SETTLEMENT_PAYMENT_METHODS).optional().or(z.literal("")),
  notes: optionalText,
});
export type DisplaySettlementInput = z.input<typeof displaySettlementSchema>;
export type DisplaySettlementData = z.output<typeof displaySettlementSchema>;

export const settlementPaymentSchema = z.object({
  paymentMethod: z.enum(SETTLEMENT_PAYMENT_METHODS),
  /** Valor desta parcela. Vazio = o que falta para quitar. */
  amount: z.coerce.number().positive("Informe o valor").max(10_000_000).optional(),
  notes: z.string().trim().max(200).optional().or(z.literal("")),
});

export const receiveFromDisplaySchema = z.object({
  paymentMethod: z.enum(SETTLEMENT_PAYMENT_METHODS, "Escolha a forma de pagamento."),
  amount: z.number("Informe o valor recebido.").min(0.01, "Informe o valor recebido.").max(9_999_999, "Valor muito alto."),
  /** Saldo que a tela mostrou, para aceitar valor acima da dívida. */
  confirmedBalance: z.number().optional(),
});

export const payCommissionSchema = z.object({
  paymentMethod: z.enum(["CASH", "PIX"], "Escolha dinheiro ou Pix."),
  amount: z.number("Valor inválido.").min(0.01, "Valor inválido."),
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

// ---------------------------------------------------------------- Clientes do representante

/** Texto do consentimento mostrado no cadastro — gravado junto com o cliente. */
export const CUSTOMER_CONSENT_TEXT =
  "O cliente autorizou o cadastro do nome, telefone e aniversário para registro das compras e, se marcado, " +
  "o contato por WhatsApp e o envio de promoções. Pode pedir a exclusão dos dados a qualquer momento.";

/** Telefone brasileiro só com dígitos e DDD (10 ou 11 dígitos); tira o 55 do começo. */
export function normalizeCustomerPhone(raw: string) {
  let digits = String(raw ?? "").replace(/[^0-9]/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) digits = digits.slice(2);
  return digits.length === 10 || digits.length === 11 ? digits : null;
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const resellerCustomerSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome").max(80, "Nome muito longo"),
    phone: z
      .string()
      .trim()
      .transform((v, ctx) => {
        const phone = normalizeCustomerPhone(v);
        if (!phone) ctx.addIssue({ code: "custom", message: "Telefone com DDD, ex.: (11) 98765-4321" });
        return phone ?? "";
      }),
    birthDay: z.coerce.number().int().min(1).max(31).nullish(),
    birthMonth: z.coerce.number().int().min(1).max(12).nullish(),
    instagram: z
      .string()
      .trim()
      .max(40)
      .transform((v) => v.replace(/^@+/, "").trim() || null)
      .nullish(),
    acceptsWhatsapp: z.boolean().default(false),
    acceptsPromotions: z.boolean().default(false),
    consent: z.literal(true, { message: "Confirme que o cliente autorizou o cadastro" }),
  })
  .refine((c) => (c.birthDay == null) === (c.birthMonth == null), {
    message: "Informe o dia e o mês do aniversário (ou deixe os dois em branco)",
  })
  .refine((c) => c.birthDay == null || c.birthMonth == null || c.birthDay <= DAYS_IN_MONTH[c.birthMonth - 1], {
    message: "Dia do aniversário inválido para o mês",
  });
export type ResellerCustomerInput = z.input<typeof resellerCustomerSchema>;

/** (11) 98765-4321 a partir dos dígitos gravados. */
export function formatCustomerPhone(phone: string) {
  return phone.length === 11
    ? `(${phone.slice(0, 2)}) ${phone.slice(2, 7)}-${phone.slice(7)}`
    : `(${phone.slice(0, 2)}) ${phone.slice(2, 6)}-${phone.slice(6)}`;
}

/** Configuração financeira do revendedor (limite, prazo e bloqueios). */
export const resellerFinanceSchema = z.object({
  /** Vazio = sem limite. */
  creditLimit: z.coerce.number().min(0, "Limite inválido").max(10_000_000).nullable(),
  paymentTermDays: z.coerce.number().int("Prazo em dias inteiros").min(0).max(180),
  blockRestockWhenOverdue: z.boolean(),
  blockRestockWhenOverLimit: z.boolean(),
});
export type ResellerFinanceInput = z.input<typeof resellerFinanceSchema>;
