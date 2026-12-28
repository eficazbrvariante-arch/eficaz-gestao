import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { REPAIR_ORDER_STATUS_LABELS, type RepairOrderStatusValue } from "@/lib/validations/repair-order";

const OPEN_LIST_LIMIT = 30;
const DONE_LIST_LIMIT = 50;

/** O que falta: passar o preço, consertar, ou nada mais na bancada. */
export type RepairNoticeKind = "QUOTE" | "TODO" | "DONE";

export type RepairNoticeView = {
  id: string;
  number: number;
  kind: RepairNoticeKind;
  statusLabel: string;
  device: string;
  customerName: string | null;
  summary: string;
  warranty: boolean;
  createdAt: string;
  createdAtMs: number;
};

export type RepairNoticesOverview = {
  quoteCount: number;
  todoCount: number;
  open: RepairNoticeView[];
  done: RepairNoticeView[];
};

/**
 * A OS não tem um campo "é orçamento". Conta como orçamento a que aguarda
 * aprovação do cliente e a que acabou de entrar sem preço ou com a palavra
 * "orçamento" no defeito ou no serviço. Garantia sem preço é serviço a fazer.
 */
export function repairNoticeKind(order: {
  status: RepairOrderStatusValue;
  total: number;
  text: string;
  warranty: boolean;
}): RepairNoticeKind {
  switch (order.status) {
    case "READY":
    case "DELIVERED":
    case "CANCELLED":
      return "DONE";
    case "AWAITING_APPROVAL":
      return "QUOTE";
    case "RECEIVED":
    case "ANALYZING":
      if (/or[cç]amento/i.test(order.text)) return "QUOTE";
      return order.total <= 0 && !order.warranty ? "QUOTE" : "TODO";
    default:
      return "TODO";
  }
}

const select = {
  id: true,
  number: true,
  status: true,
  brand: true,
  model: true,
  reportedDefects: true,
  warrantyOriginalId: true,
  createdAt: true,
  customer: { select: { name: true } },
  items: { select: { description: true, unitPrice: true, quantity: true } },
} as const;

/** OS da assistência para o painel de mensagens do Administrador, da mais nova para a mais antiga. */
export async function getRepairNotices(tenantId: string): Promise<RepairNoticesOverview> {
  const [openRows, doneRows] = await Promise.all([
    prisma.repairOrder.findMany({
      where: { tenantId, status: { notIn: ["READY", "DELIVERED", "CANCELLED"] } },
      orderBy: { createdAt: "desc" },
      select,
    }),
    prisma.repairOrder.findMany({
      where: { tenantId, status: { in: ["READY", "DELIVERED", "CANCELLED"] } },
      orderBy: { createdAt: "desc" },
      take: DONE_LIST_LIMIT,
      select,
    }),
  ]);

  const toView = (row: (typeof openRows)[number]): RepairNoticeView => {
    const services = row.items.map((item) => item.description).join(", ");
    const warranty = row.warrantyOriginalId !== null;
    return {
      id: row.id,
      number: row.number,
      kind: repairNoticeKind({
        status: row.status,
        total: row.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0),
        text: `${row.reportedDefects ?? ""} ${services}`,
        warranty,
      }),
      statusLabel: REPAIR_ORDER_STATUS_LABELS[row.status],
      device: `${row.brand} ${row.model}`.trim(),
      customerName: row.customer?.name ?? null,
      summary: services || row.reportedDefects || "",
      warranty,
      createdAt: formatDateTime(row.createdAt),
      createdAtMs: row.createdAt.getTime(),
    };
  };

  const open = openRows.map(toView);
  const quoteCount = open.filter((order) => order.kind === "QUOTE").length;
  return {
    quoteCount,
    todoCount: open.length - quoteCount,
    open: open.slice(0, OPEN_LIST_LIMIT),
    done: doneRows.map(toView),
  };
}
