import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { addDaysISO, currentMonthStartISO, monthRange, periodRange, todayISO, todayRange } from "@/lib/format";
import { mobileRestockSchema, mobileSaleSchema } from "@/lib/validations/br-mobile";
import { round2 } from "@/modules/displays/transfer";
import { createResellerSale, getResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { createRestockRequest } from "@/modules/reseller-portal/portal-service";
import { computeMobileBalance } from "./mobile-balance";
import { mobileCatalogWhere } from "./mobile-catalog";

/**
 * Venda, ganhos e reposição do motoboy. A venda é a mesma `ResellerSale` do
 * portal (preço, repasse e baixa sempre pelo servidor); aqui entram só as
 * regras da mochila.
 */

type Tx = Prisma.TransactionClient;

export async function sellFromBackpack(tenantId: string, resellerId: string, input: unknown) {
  const parsed = mobileSaleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  const { items, paymentMethod, clientRequestId, expectedTotal } = parsed.data;

  const [reseller, repeated] = await Promise.all([
    prisma.reseller.findFirst({
      where: { id: resellerId, tenantId, channel: "MOBILE", status: { not: "INACTIVE" } },
      select: {
        mobilePayments: true,
        displays: {
          where: { channel: "MOBILE" },
          select: { id: true, items: { select: { productId: true, unitPrice: true } } },
          take: 1,
        },
      },
    }),
    prisma.resellerSale.findUnique({
      where: { resellerId_clientRequestId: { resellerId, clientRequestId } },
      select: { id: true },
    }),
  ]);
  const backpack = reseller?.displays[0];
  if (!backpack) return { ok: false, error: "Mochila não encontrada. Fale com a loja." } as const;

  // Venda já gravada e reenviada (internet que caiu): devolve a mesma, sem conferir de novo.
  if (!repeated) {
    if (!reseller.mobilePayments.includes(paymentMethod)) {
      return { ok: false, error: "Esta forma de pagamento não está liberada para você." } as const;
    }
    const prices = new Map(backpack.items.map((i) => [i.productId, Number(i.unitPrice)]));
    const total = round2(items.reduce((acc, i) => acc + i.quantity * (prices.get(i.productId) ?? 0), 0));
    if (total !== round2(expectedTotal)) {
      return { ok: false, error: "O preço de um produto mudou. Volte e confira o total antes de vender." } as const;
    }
  }
  const result = await createResellerSale(tenantId, resellerId, { displayId: backpack.id, clientRequestId, paymentMethod, items });
  if (result.ok) return result;
  // Dois envios juntos da última unidade: o segundo acha a mochila vazia, mas a venda já entrou.
  const saved = await prisma.resellerSale.findUnique({
    where: { resellerId_clientRequestId: { resellerId, clientRequestId } },
    select: { id: true },
  });
  const receipt = saved && (await getResellerReceipt(tenantId, resellerId, saved.id));
  return receipt ? ({ ok: true, data: receipt } as const) : ({ ok: false, error: result.error } as const);
}

/**
 * Conta em aberto de cada motoboy: vendas e perdas ainda sem acerto, mais o que
 * ficou do último acerto (`netAmount − paidAmount`). Só o último conta, porque
 * cada acerto já traz dentro dele a sobra do anterior.
 */
export async function getOpenBalances(tenantId: string, resellerIds: string[], client: Tx | typeof prisma = prisma) {
  const backpack = { channel: "MOBILE" as const, resellerId: { in: resellerIds } };
  const [sales, losses, adjustments, last] = await Promise.all([
    client.resellerSale.groupBy({
      by: ["resellerId", "paymentMethod"],
      where: { tenantId, resellerId: { in: resellerIds }, status: "COMPLETED", settlementId: null },
      _sum: { total: true, transferTotal: true },
    }),
    client.displayOccurrence.findMany({
      where: { tenantId, settlementId: null, chargedToReseller: true, display: backpack },
      select: { chargedAmount: true, display: { select: { resellerId: true } } },
    }),
    client.partnerAdjustment.groupBy({
      by: ["resellerId"],
      where: { tenantId, resellerId: { in: resellerIds }, settlementId: null },
      _sum: { amount: true },
    }),
    client.displaySettlement.findMany({
      where: { tenantId, display: backpack, undoneAt: null },
      orderBy: { createdAt: "desc" },
      distinct: ["displayId"],
      select: { netAmount: true, paidAmount: true, display: { select: { resellerId: true } } },
    }),
  ]);
  return new Map(
    resellerIds.map((id) => {
      const previous = last.find((s) => s.display.resellerId === id);
      return [
        id,
        computeMobileBalance(
          sales
            .filter((s) => s.resellerId === id)
            .map((s) => ({
              paymentMethod: s.paymentMethod,
              total: Number(s._sum.total ?? 0),
              transferTotal: Number(s._sum.transferTotal ?? 0),
            })),
          {
            losses: losses.filter((l) => l.display.resellerId === id).reduce((acc, l) => acc + Number(l.chargedAmount), 0),
            previous:
              (previous ? Number(previous.netAmount) - Number(previous.paidAmount) : 0) +
              Number(adjustments.find((a) => a.resellerId === id)?._sum.amount ?? 0),
          }
        ),
      ] as const;
    })
  );
}

export async function getOpenBalance(tenantId: string, resellerId: string, client: Tx | typeof prisma = prisma) {
  return (await getOpenBalances(tenantId, [resellerId], client)).get(resellerId)!;
}

/** Vendas e ganho de hoje e do mês, no fuso da loja. Cancelada não conta. */
export async function getMobileEarnings(tenantId: string, resellerId: string) {
  const sumFrom = async (range: { start: Date; end: Date }) => {
    const { _sum, _count } = await prisma.resellerSale.aggregate({
      where: { tenantId, resellerId, status: "COMPLETED", createdAt: { gte: range.start, lt: range.end } },
      _sum: { total: true, transferTotal: true },
      _count: true,
    });
    const total = Number(_sum.total ?? 0);
    return { sales: _count, total: round2(total), gain: round2(total - Number(_sum.transferTotal ?? 0)) };
  };
  const [today, month] = await Promise.all([sumFrom(todayRange()), sumFrom(monthRange(currentMonthStartISO()))]);
  return { today, month };
}

// ---------------------------------------------------------------- Reposição

const OPEN = ["OPEN", "PARTIAL"] as const;

export async function requestMobileRestock(tenantId: string, resellerId: string, input: unknown) {
  const parsed = mobileRestockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  const { items, notes } = parsed.data;
  const ids = [...new Set(items.map((i) => i.productId))];
  const [open, allowed] = await Promise.all([
    prisma.restockRequest.count({ where: { tenantId, resellerId, status: { in: [...OPEN] } } }),
    prisma.product.count({
      where: { ...mobileCatalogWhere(tenantId), id: { in: ids } },
    }),
  ]);
  if (open > 0) return { ok: false, error: "Você já tem um pedido em aberto. Cancele ele para pedir de novo." } as const;
  if (allowed !== ids.length) return { ok: false, error: "Um dos produtos saiu do catálogo. Atualize a tela." } as const;
  return createRestockRequest(tenantId, resellerId, { items, notes });
}

/** Motoboy desiste, ou a loja recusa. Só mexe em pedido em aberto. */
export async function cancelMobileRestock(tenantId: string, resellerId: string, requestId: string, userId: string | null = null) {
  const { count } = await prisma.restockRequest.updateMany({
    where: { id: requestId, tenantId, resellerId, reseller: { channel: "MOBILE" }, status: { in: [...OPEN] } },
    data: { status: "CANCELED", handledAt: new Date(), handledById: userId },
  });
  return count > 0;
}

export async function listMobileRestocks(tenantId: string, resellerId: string, options: { onlyOpen?: boolean; take?: number } = {}) {
  const rows = await prisma.restockRequest.findMany({
    where: { tenantId, resellerId, reseller: { channel: "MOBILE" }, ...(options.onlyOpen && { status: { in: [...OPEN] } }) },
    orderBy: { createdAt: "desc" },
    take: options.take ?? 10,
    select: {
      id: true, status: true, createdAt: true, notes: true,
      items: { select: { productId: true, quantity: true, product: { select: { name: true } } } },
    },
  });
  return rows.map((r) => ({
    ...r,
    items: r.items.map((i) => ({ productId: i.productId, quantity: i.quantity, name: i.product.name })),
  }));
}

// ---------------------------------------------------------------- Painel da loja

/** Últimos dias com venda somada por dia, no fuso da loja. Dia sem venda vem zerado. */
export async function getMobileTrend(tenantId: string, days = 7) {
  const today = todayISO();
  const from = addDaysISO(today, 1 - days);
  const { start, end } = periodRange(from, today);
  const sales = await prisma.resellerSale.findMany({
    where: { tenantId, reseller: { channel: "MOBILE" }, status: "COMPLETED", createdAt: { gte: start, lt: end } },
    select: { createdAt: true, total: true },
  });
  return Array.from({ length: days }, (_, index) => {
    const date = addDaysISO(from, index);
    const mine = sales.filter((s) => todayISO(s.createdAt) === date);
    return { date, count: mine.length, total: round2(mine.reduce((acc, s) => acc + Number(s.total), 0)) };
  });
}
export type TrendDay = Awaited<ReturnType<typeof getMobileTrend>>[number];

/** Resumo de todos os motoboys para a tela principal do BR Mobile. */
export async function getMobileActivity(tenantId: string) {
  const channel = { channel: "MOBILE" as const };
  const sales = (range: { start: Date; end: Date }) =>
    prisma.resellerSale.aggregate({
      where: { tenantId, reseller: channel, status: "COMPLETED", createdAt: { gte: range.start, lt: range.end } },
      _sum: { total: true },
      _count: true,
    });
  const [ranking, unchecked, disputes, today, month, requests] = await Promise.all([
    prisma.resellerSale.groupBy({
      by: ["resellerId"],
      where: { tenantId, reseller: channel, status: "COMPLETED", createdAt: { gte: monthRange(currentMonthStartISO()).start } },
      _sum: { total: true },
      _count: true,
      orderBy: { _sum: { total: "desc" } },
      take: 5,
    }),
    // Pix e cartão que a loja ainda não achou na maquininha.
    prisma.resellerSale.aggregate({
      where: { tenantId, reseller: channel, status: "COMPLETED", paymentMethod: { not: "CASH" }, settlementId: null, machineCheckedAt: null },
      _sum: { total: true },
      _count: true,
    }),
    prisma.saleDispute.count({ where: { tenantId, resolvedAt: null, sale: { reseller: channel } } }),
    sales(todayRange()),
    sales(monthRange(currentMonthStartISO())),
    prisma.restockRequest.findMany({
      where: { tenantId, reseller: channel, status: { in: [...OPEN] } },
      select: { resellerId: true },
    }),
  ]);
  return {
    today: { sales: today._count, total: Number(today._sum.total ?? 0) },
    month: { sales: month._count, total: Number(month._sum.total ?? 0) },
    requestsFrom: requests.map((r) => r.resellerId),
    unchecked: { sales: unchecked._count, total: Number(unchecked._sum.total ?? 0) },
    openDisputes: disputes,
    /** Quem mais vendeu no mês. */
    ranking: ranking.map((r) => ({ resellerId: r.resellerId, sales: r._count, total: Number(r._sum.total ?? 0) })),
  };
}
