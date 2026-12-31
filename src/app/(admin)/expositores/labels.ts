import type { BadgeVariant } from "@/components/ui/badge";

export const RESELLER_STATUS_LABELS = {
  PROSPECT: "Possível revendedor",
  NEGOTIATING: "Em negociação",
  ACTIVE: "Ativo",
  SUSPENDED: "Suspenso",
  CLOSING: "Em encerramento",
  INACTIVE: "Encerrado",
} as const;

export const RESELLER_STATUS_BADGE: Record<keyof typeof RESELLER_STATUS_LABELS, BadgeVariant> = {
  PROSPECT: "info",
  NEGOTIATING: "warning",
  ACTIVE: "success",
  SUSPENDED: "danger",
  CLOSING: "warning",
  INACTIVE: "neutral",
};

export const DISPLAY_STATUS_LABELS = {
  AVAILABLE: "Na loja",
  INSTALLED: "Instalado",
  RETIRED: "Aposentado",
} as const;

export const DISPLAY_STATUS_BADGE: Record<keyof typeof DISPLAY_STATUS_LABELS, BadgeVariant> = {
  AVAILABLE: "neutral",
  INSTALLED: "success",
  RETIRED: "danger",
};

export const PAYMENT_LABELS: Record<string, string> = {
  CASH: "Dinheiro",
  PIX: "Pix",
  DEBIT: "Débito",
  CREDIT: "Crédito",
};

/** Como um acerto foi pago; inclui o saldo que ele já tinha, que não é forma de receber. */
export const paidWithLabel = (method: string) =>
  method === "STORE_CREDIT" ? "Saldo que ele tinha" : (PAYMENT_LABELS[method] ?? method);

export const MOVEMENT_LABELS = {
  LOAD: "Carga",
  RETURN: "Recolhido",
  SOLD: "Vendido",
  SALE_CANCEL: "Venda cancelada",
  LOSS: "Perda",
} as const;
