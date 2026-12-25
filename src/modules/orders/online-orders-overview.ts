import { prisma } from "@/lib/prisma";
import { formatBRL, formatDateTime } from "@/lib/format";
import { waitingLabel } from "./waiting-label";

const NEW_ORDERS_PREVIEW = 5;
/** Cancelado é aviso recente, não histórico: o total de sempre fica na tela de Pedidos. */
export const CANCELLED_WINDOW_DAYS = 7;

export type OnlineOrdersOverview = {
  updatedAt: string;
  counts: { NEW: number; CONFIRMED: number; PREPARING: number; SHIPPED: number; CANCELLED: number };
  /** Há quanto tempo o pedido novo mais antigo espera a loja. */
  oldestWaiting: string | null;
  newOrders: { id: string; number: number; customerName: string; total: string; waiting: string; whatsapp: boolean }[];
};

/**
 * Situação dos pedidos online para o quadro do Dashboard. Os abertos contam
 * qualquer data (não seguem o filtro Hoje/7/30 dias): pedido antigo esquecido
 * é justamente o que o quadro precisa mostrar.
 */
export async function getOnlineOrdersOverview(tenantId: string, now = new Date()): Promise<OnlineOrdersOverview> {
  const cancelledSince = new Date(now.getTime() - CANCELLED_WINDOW_DAYS * 86_400_000);
  const [open, cancelled, newOrders, oldest] = await Promise.all([
    prisma.order.groupBy({
      by: ["status"],
      where: { tenantId, status: { in: ["NEW", "CONFIRMED", "PREPARING", "SHIPPED"] } },
      _count: true,
    }),
    prisma.order.count({ where: { tenantId, status: "CANCELLED", cancelledAt: { gte: cancelledSince } } }),
    prisma.order.findMany({
      where: { tenantId, status: "NEW" },
      select: { id: true, number: true, customerName: true, total: true, createdAt: true, origin: true },
      orderBy: { createdAt: "desc" },
      take: NEW_ORDERS_PREVIEW,
    }),
    prisma.order.findFirst({
      where: { tenantId, status: "NEW" },
      select: { createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const count = (status: string) => open.find((row) => row.status === status)?._count ?? 0;

  return {
    updatedAt: formatDateTime(now).slice(-5),
    counts: {
      NEW: count("NEW"),
      CONFIRMED: count("CONFIRMED"),
      PREPARING: count("PREPARING"),
      SHIPPED: count("SHIPPED"),
      CANCELLED: cancelled,
    },
    oldestWaiting: oldest ? waitingLabel(oldest.createdAt, now) : null,
    newOrders: newOrders.map((order) => ({
      id: order.id,
      number: order.number,
      customerName: order.customerName,
      total: formatBRL(order.total),
      waiting: waitingLabel(order.createdAt, now),
      whatsapp: order.origin === "WHATSAPP",
    })),
  };
}
