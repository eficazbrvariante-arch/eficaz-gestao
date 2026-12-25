import { ORDER_FLOW } from "./order-status";
import type { OrderStatus } from "@/generated/prisma/enums";

/** Quantos pedidos vão por chamada: lote pequeno não estoura o tempo do servidor e mostra andamento. */
export const BULK_CHUNK_SIZE = 10;

export const BULK_COMMANDS = [
  { status: "CONFIRMED", label: "Confirmar" },
  { status: "PREPARING", label: "Em separação" },
  { status: "SHIPPED", label: "Saiu para entrega" },
  { status: "COMPLETED", label: "Concluir" },
  { status: "CANCELLED", label: "Cancelar" },
] as const;

export type BulkStatus = (typeof BULK_COMMANDS)[number]["status"];

export const CANCEL_REASONS = ["Cliente desistiu", "Sem estoque", "Cliente não respondeu", "Pedido repetido"];

export const isOpenOrder = (status: OrderStatus) => status !== "COMPLETED" && status !== "CANCELLED";

/**
 * Em lote só se mexe em pedido aberto e só para a frente: marcar 10 pedidos por
 * engano não pode devolver um que já saiu para entrega nem cancelar um concluído.
 */
export function canApplyInBulk(from: OrderStatus, to: BulkStatus): boolean {
  if (!isOpenOrder(from)) return false;
  return to === "CANCELLED" || ORDER_FLOW.indexOf(to) > ORDER_FLOW.indexOf(from);
}
