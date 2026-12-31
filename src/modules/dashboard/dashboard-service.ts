import type { CustomPeriod } from "@/lib/custom-period";
import { prisma } from "@/lib/prisma";
import { bucketSalesByHour, dashboardWindows, type HourBucket } from "./dashboard-metrics";

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export type DashboardTotals = {
  revenue: number;
  grossProfit: number;
  salesCount: number;
  averageTicket: number;
};

export type DashboardSales = {
  periodLabel: string;
  days: number;
  current: DashboardTotals;
  previous: DashboardTotals;
  itemsSold: number;
  /** Unidades trocadas por defeito no período (data do registro da troca). */
  exchangedItems: number;
  /**
   * Descontos dados no período: quanto a loja deixou de ganhar e quantos foram.
   * Conta cada item com desconto e cada venda com benefício de convênio. Preço
   * promocional do cadastro não entra: a venda não guarda o preço cheio.
   */
  discounts: { amount: number; count: number };
  topProducts: { name: string; quantity: number }[];
  bySeller: { sellerId: string; name: string; count: number; total: number }[];
  byHour: HourBucket[];
};

function toTotals(revenueRaw: unknown, costRaw: unknown, salesCount: number): DashboardTotals {
  const revenue = round2(Number(revenueRaw ?? 0));
  return {
    revenue,
    grossProfit: round2(revenue - Number(costRaw ?? 0)),
    salesCount,
    averageTicket: salesCount > 0 ? round2(revenue / salesCount) : 0,
  };
}

/**
 * Números de venda do Dashboard. Mesma base de sempre desta tela: vendas do
 * PDV concluídas (pedido online concluído entra em Relatórios, não aqui).
 * Devolve tudo; quem esconde valor financeiro conforme o perfil é a página.
 */
export async function getDashboardSales(
  tenantId: string,
  period: number | CustomPeriod,
  now = new Date()
): Promise<DashboardSales> {
  const { current, previous, days, label } = dashboardWindows(period, now);
  const inPeriod = { gte: current.start, lt: current.end };
  const saleWhere = { tenantId, status: "COMPLETED" as const, createdAt: inPeriod };

  const [sales, previousAgg, itemsAgg, topItems, defects, discountedItems] = await Promise.all([
    prisma.sale.findMany({
      where: saleWhere,
      select: {
        createdAt: true,
        total: true,
        costTotal: true,
        discount: true,
        convenioDiscount: true,
        sellerId: true,
        seller: { select: { name: true } },
      },
    }),
    prisma.sale.aggregate({
      where: {
        tenantId,
        status: "COMPLETED",
        createdAt: { gte: previous.start, lt: previous.end },
      },
      _sum: { total: true, costTotal: true },
      _count: true,
    }),
    prisma.saleItem.aggregate({ where: { sale: saleWhere }, _sum: { quantity: true } }),
    prisma.saleItem.groupBy({
      by: ["nameSnapshot"],
      where: { sale: saleWhere },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: "desc" } },
      take: 5,
    }),
    prisma.saleItemDefect.aggregate({
      where: { tenantId, reportedAt: inPeriod },
      _sum: { quantity: true },
    }),
    prisma.saleItem.count({ where: { sale: saleWhere, discount: { gt: 0 } } }),
  ]);

  const bySeller = new Map<string, DashboardSales["bySeller"][number]>();
  let revenue = 0;
  let cost = 0;
  let discountAmount = 0;
  let convenioCount = 0;
  for (const sale of sales) {
    const total = Number(sale.total);
    revenue += total;
    cost += Number(sale.costTotal);
    discountAmount += Number(sale.discount) + Number(sale.convenioDiscount);
    if (Number(sale.convenioDiscount) > 0) convenioCount += 1;
    const row = bySeller.get(sale.sellerId);
    if (row) {
      row.count += 1;
      row.total = round2(row.total + total);
    } else {
      bySeller.set(sale.sellerId, {
        sellerId: sale.sellerId,
        name: sale.seller.name,
        count: 1,
        total,
      });
    }
  }

  return {
    periodLabel: label,
    days,
    current: toTotals(revenue, cost, sales.length),
    previous: toTotals(previousAgg._sum.total, previousAgg._sum.costTotal, previousAgg._count),
    itemsSold: itemsAgg._sum.quantity ?? 0,
    exchangedItems: defects._sum.quantity ?? 0,
    discounts: { amount: round2(discountAmount), count: discountedItems + convenioCount },
    topProducts: topItems.map((item) => ({
      name: item.nameSnapshot,
      quantity: item._sum.quantity ?? 0,
    })),
    bySeller: [...bySeller.values()].sort((a, b) => b.total - a.total),
    byHour: bucketSalesByHour(sales.map((s) => ({ createdAt: s.createdAt, total: Number(s.total) }))),
  };
}
