import type { BadgeVariant } from "@/components/ui/badge";

export const CATEGORY_LABELS = { MOTOBOY: "Motoboy", APP_DRIVER: "Motorista de aplicativo", OTHER: "Outro" } as const;

export const SHIPMENT_STATUS: Record<"PENDING" | "RECEIVED" | "PROBLEM" | "CANCELED", { label: string; variant: BadgeVariant }> = {
  PENDING: { label: "Aguardando ele confirmar", variant: "warning" },
  RECEIVED: { label: "Recebido", variant: "success" },
  PROBLEM: { label: "Veio diferente", variant: "danger" },
  CANCELED: { label: "Cancelado", variant: "neutral" },
};

export const PAYMENT_LABELS: Record<string, string> = { PIX: "Pix", CASH: "Dinheiro", DEBIT: "Débito", CREDIT: "Crédito" };
