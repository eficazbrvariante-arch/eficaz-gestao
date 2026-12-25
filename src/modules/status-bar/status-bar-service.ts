import { prisma } from "@/lib/prisma";
import {
  canManageCreditoEficaz,
  canManageFiado,
  canManageRepairOrders,
  canSell,
  canViewDashboard,
} from "@/lib/permissions";
import type { UserRole } from "@/generated/prisma/enums";

/**
 * Barra de status fixa do painel (acima do "Bem-vindo"). Pedido do dono: ver
 * num relance quem está devendo e o que está pendente, sem abrir aba por aba.
 *
 * Só contagens/somas leves — roda a cada navegação do painel (layout) e a cada
 * atualização automática da barra, então nada de carregar listas inteiras.
 * Cada item só aparece pra quem tem permissão de abrir a tela de destino; um
 * item `null` significa "sem permissão", nunca "zerado".
 */

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

/** Status de OS que ainda exigem alguma ação da loja (nem entregue, nem cancelada). */
const OPEN_REPAIR_STATUSES = [
  "RECEIVED",
  "ANALYZING",
  "AWAITING_APPROVAL",
  "APPROVED",
  "IN_REPAIR",
  "AWAITING_PART",
  "READY",
] as const;

export type StatusBarData = {
  /** Momento da consulta — o cliente usa pra decidir qual dado é o mais novo. */
  fetchedAt: number;
  cash: {
    open: boolean;
    openedByName: string | null;
    salesCount: number;
    /** Só preenchido para quem vê o Dashboard (valor do caixa é informação gerencial). */
    salesTotal: number | null;
  } | null;
  fiado: {
    customersOwing: number;
    totalOpen: number;
    overdueCustomers: number;
    totalOverdue: number;
  } | null;
  creditoEficaz: {
    overdueCustomers: number;
    totalOverdue: number;
    pendingApplications: number;
  } | null;
  repairs: {
    open: number;
    ready: number;
    awaitingApproval: number;
    awaitingPart: number;
  } | null;
  onlineOrders: {
    newCount: number;
    inProgress: number;
  } | null;
  convenioSignups: number | null;
};

async function getCashStatus(tenantId: string, withTotal: boolean) {
  const register = await prisma.cashRegister.findFirst({
    where: { tenantId, status: "OPEN" },
    select: { id: true, openedBy: { select: { name: true } } },
    orderBy: { openedAt: "desc" },
  });
  if (!register) {
    return { open: false, openedByName: null, salesCount: 0, salesTotal: withTotal ? 0 : null };
  }
  const agg = await prisma.sale.aggregate({
    where: { tenantId, cashRegisterId: register.id, status: "COMPLETED" },
    _sum: { total: true },
    _count: true,
  });
  return {
    open: true,
    openedByName: register.openedBy?.name ?? null,
    salesCount: agg._count,
    salesTotal: withTotal ? round2(Number(agg._sum.total ?? 0)) : null,
  };
}

async function getFiadoStatus(tenantId: string, now: Date) {
  const [open, overdue] = await Promise.all([
    prisma.fiadoEntry.groupBy({
      by: ["customerId"],
      where: { tenantId, status: "PENDING" },
      _sum: { amount: true },
    }),
    prisma.fiadoEntry.groupBy({
      by: ["customerId"],
      where: { tenantId, status: "PENDING", dueDate: { lt: now } },
      _sum: { amount: true },
    }),
  ]);
  const sum = (rows: { _sum: { amount: unknown } }[]) =>
    round2(rows.reduce((acc, row) => acc + Number(row._sum.amount ?? 0), 0));
  return {
    customersOwing: open.length,
    totalOpen: sum(open),
    overdueCustomers: overdue.length,
    totalOverdue: sum(overdue),
  };
}

async function getCreditoEficazStatus(tenantId: string, now: Date) {
  const [overdueUsages, pendingApplications] = await Promise.all([
    prisma.creditoEficazUsage.findMany({
      where: { tenantId, status: "OPEN", dueDate: { lt: now } },
      select: { customerId: true, amount: true, payments: { select: { amount: true } } },
    }),
    prisma.creditoEficazApplication.count({
      where: { tenantId, status: { in: ["UNDER_REVIEW", "INFO_REQUESTED"] } },
    }),
  ]);
  const customers = new Set<string>();
  let totalOverdue = 0;
  for (const usage of overdueUsages) {
    const remaining = round2(
      Number(usage.amount) - usage.payments.reduce((acc, p) => acc + Number(p.amount), 0)
    );
    if (remaining <= 0) continue;
    customers.add(usage.customerId);
    totalOverdue = round2(totalOverdue + remaining);
  }
  return { overdueCustomers: customers.size, totalOverdue, pendingApplications };
}

async function getRepairStatus(tenantId: string) {
  const grouped = await prisma.repairOrder.groupBy({
    by: ["status"],
    where: { tenantId, status: { in: [...OPEN_REPAIR_STATUSES] } },
    _count: true,
  });
  const count = (status: string) => grouped.find((row) => row.status === status)?._count ?? 0;
  return {
    open: grouped.reduce((acc, row) => acc + row._count, 0),
    ready: count("READY"),
    awaitingApproval: count("AWAITING_APPROVAL"),
    awaitingPart: count("AWAITING_PART"),
  };
}

async function getOnlineOrderStatus(tenantId: string) {
  const grouped = await prisma.order.groupBy({
    by: ["status"],
    where: { tenantId, status: { in: ["NEW", "CONFIRMED", "PREPARING", "SHIPPED"] } },
    _count: true,
  });
  const newCount = grouped.find((row) => row.status === "NEW")?._count ?? 0;
  const total = grouped.reduce((acc, row) => acc + row._count, 0);
  return { newCount, inProgress: total - newCount };
}

export async function getStatusBarData(
  tenantId: string,
  role: UserRole,
  now = new Date()
): Promise<StatusBarData> {
  const sells = canSell(role);
  const [cash, fiado, creditoEficaz, repairs, onlineOrders, convenioSignups] = await Promise.all([
    sells ? getCashStatus(tenantId, canViewDashboard(role)) : null,
    canManageFiado(role) ? getFiadoStatus(tenantId, now) : null,
    canManageCreditoEficaz(role) ? getCreditoEficazStatus(tenantId, now) : null,
    canManageRepairOrders(role) ? getRepairStatus(tenantId) : null,
    sells ? getOnlineOrderStatus(tenantId) : null,
    sells
      ? prisma.convenioMember.count({
          where: { tenantId, status: "PENDING", convenio: { active: true } },
        })
      : null,
  ]);

  return {
    fetchedAt: now.getTime(),
    cash,
    fiado,
    creditoEficaz,
    repairs,
    onlineOrders,
    convenioSignups,
  };
}
