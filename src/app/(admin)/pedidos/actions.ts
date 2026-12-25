"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canSell } from "@/lib/permissions";
import { updateOrderStatus } from "@/modules/orders/order-service";
import { ORDER_STATUS_LABELS } from "@/modules/orders/order-status";
import { recordAudit } from "@/modules/audit/audit-service";
import { canApplyInBulk } from "@/modules/orders/bulk-order-actions";
import {
  bulkOrderStatusSchema,
  orderStatusSchema,
  type BulkOrderStatusInput,
  type OrderStatusInput,
} from "@/lib/validations/order";
import type { OrderStatus } from "@/generated/prisma/enums";

async function auditStatusChange(
  user: { id: string; tenantId: string; name?: string | null; email?: string | null },
  order: { id: string; number: number | undefined },
  status: OrderStatus,
  reason?: string
) {
  const isCancel = status === "CANCELLED";
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: isCancel ? "order.cancel" : "order.status_change",
    entity: "Order",
    entityId: order.id,
    description: isCancel
      ? `Cancelou o pedido #${order.number}. Motivo: ${reason}`
      : `Marcou o pedido #${order.number} como ${ORDER_STATUS_LABELS[status]}.`,
  });
}

export async function updateOrderStatusAction(orderId: string, input: OrderStatusInput) {
  const user = await requireUser();
  if (!canSell(user.role)) {
    return { error: "Seu perfil não tem permissão para gerenciar pedidos." };
  }

  const parsed = orderStatusSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const result = await updateOrderStatus(
    user.tenantId,
    orderId,
    user.id,
    parsed.data.status,
    parsed.data.reason
  );
  if (!result.ok) return { error: result.error };

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { number: true },
  });
  await auditStatusChange(user, { id: orderId, number: order?.number }, parsed.data.status, parsed.data.reason);

  revalidatePath("/pedidos");
  revalidatePath(`/pedidos/${orderId}`);
  revalidatePath("/produtos");
  revalidatePath("/estoque");
  revalidatePath("/dashboard");

  return { success: "Pedido atualizado." };
}

export type BulkOrderResult =
  | { error: string }
  | { done: number; failed: { number: number; error: string }[] };

/**
 * Mesmo comando para vários pedidos. Cada um passa pela rotina de sempre
 * (`updateOrderStatus`), um por vez: dois pedidos do mesmo produto não disputam
 * a baixa de estoque, e um que falhe não impede os outros.
 */
export async function bulkUpdateOrderStatusAction(input: BulkOrderStatusInput): Promise<BulkOrderResult> {
  const user = await requireUser();
  if (!canSell(user.role)) {
    return { error: "Seu perfil não tem permissão para gerenciar pedidos." };
  }

  const parsed = bulkOrderStatusSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { status, reason } = parsed.data;

  const orders = await prisma.order.findMany({
    where: { tenantId: user.tenantId, id: { in: parsed.data.orderIds } },
    select: { id: true, number: true, status: true },
    orderBy: { number: "asc" },
  });

  let done = 0;
  const failed: { number: number; error: string }[] = [];
  for (const order of orders) {
    if (!canApplyInBulk(order.status, status)) {
      failed.push({ number: order.number, error: `já está como ${ORDER_STATUS_LABELS[order.status]}` });
      continue;
    }
    const result = await updateOrderStatus(user.tenantId, order.id, user.id, status, reason);
    if (!result.ok) {
      failed.push({ number: order.number, error: result.error });
      continue;
    }
    done += 1;
    await auditStatusChange(user, order, status, reason);
  }

  revalidatePath("/pedidos");
  revalidatePath("/produtos");
  revalidatePath("/estoque");
  revalidatePath("/dashboard");
  return { done, failed };
}
