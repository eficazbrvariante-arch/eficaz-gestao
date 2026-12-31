import { prisma } from "@/lib/prisma";

/**
 * Lado da LOJA dos fechamentos de caixa do portal: a cópia de cada
 * fechamento do representante, com o resumo por meio de pagamento e as
 * vendas que entraram nele. "Conferir" só tira o aviso de novidade do painel
 * — não mexe em acerto nem em repasse.
 */

export type StoreClosingSale = {
  id: string;
  number: number;
  createdAt: Date;
  paymentMethod: string;
  total: number;
  itemsCount: number;
  displayCode: string;
  items: { name: string; quantity: number; total: number }[];
};

export type StoreClosing = {
  id: string;
  resellerId: string;
  resellerName: string;
  periodStart: Date;
  createdAt: Date;
  salesCount: number;
  itemsSold: number;
  total: number;
  transferTotal: number;
  gainTotal: number;
  cashTotal: number;
  pixTotal: number;
  debitTotal: number;
  creditTotal: number;
  reviewedAt: Date | null;
  reviewedByName: string | null;
  sales: StoreClosingSale[];
};

export async function listStoreCashClosings(
  tenantId: string,
  opts: { resellerId?: string; onlyPending?: boolean; take?: number; createdAt?: { gte: Date; lt: Date } } = {}
): Promise<StoreClosing[]> {
  const closings = await prisma.resellerCashClosing.findMany({
    where: {
      tenantId,
      reseller: { channel: "DISPLAY" },
      ...(opts.resellerId && { resellerId: opts.resellerId }),
      ...(opts.onlyPending && { reviewedAt: null }),
      createdAt: opts.createdAt,
    },
    orderBy: { createdAt: "desc" },
    take: opts.take ?? 50,
    include: {
      reseller: { select: { name: true } },
      sales: {
        where: { status: "COMPLETED" },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          number: true,
          createdAt: true,
          paymentMethod: true,
          total: true,
          itemsCount: true,
          display: { select: { code: true } },
          items: { select: { name: true, quantity: true, unitPrice: true } },
        },
      },
    },
  });

  return closings.map((c) => ({
    id: c.id,
    resellerId: c.resellerId,
    resellerName: c.reseller.name,
    periodStart: c.periodStart,
    createdAt: c.createdAt,
    salesCount: c.salesCount,
    itemsSold: c.itemsSold,
    total: Number(c.total),
    transferTotal: Number(c.transferTotal),
    gainTotal: Number(c.gainTotal),
    cashTotal: Number(c.cashTotal),
    pixTotal: Number(c.pixTotal),
    debitTotal: Number(c.debitTotal),
    creditTotal: Number(c.creditTotal),
    reviewedAt: c.reviewedAt,
    reviewedByName: c.reviewedByName,
    sales: c.sales.map((s) => ({
      id: s.id,
      number: s.number,
      createdAt: s.createdAt,
      paymentMethod: s.paymentMethod,
      total: Number(s.total),
      itemsCount: s.itemsCount,
      displayCode: s.display.code,
      items: s.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        // `unitPrice` já é o preço praticado (com desconto), igual ao comprovante.
        total: Math.round(Number(i.unitPrice) * i.quantity * 100) / 100,
      })),
    })),
  }));
}

/** Quantos fechamentos chegaram e a loja ainda não conferiu. */
export function countPendingCashClosings(tenantId: string) {
  return prisma.resellerCashClosing.count({ where: { tenantId, reseller: { channel: "DISPLAY" }, reviewedAt: null } });
}

/** Marca como conferido (ou desfaz). Devolve false se o fechamento não é desta empresa. */
export async function setCashClosingReviewed(
  tenantId: string,
  closingId: string,
  reviewed: boolean,
  reviewerName: string
) {
  const result = await prisma.resellerCashClosing.updateMany({
    where: { id: closingId, tenantId },
    data: reviewed
      ? { reviewedAt: new Date(), reviewedByName: reviewerName }
      : { reviewedAt: null, reviewedByName: null },
  });
  return result.count > 0;
}
