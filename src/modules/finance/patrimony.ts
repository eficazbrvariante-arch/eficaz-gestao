import { prisma } from "@/lib/prisma";
import type { ResellerChannel } from "@/generated/prisma/enums";
import { getOpenBalances } from "@/modules/br-mobile/mobile-sales-service";
import { IN_TRANSIT, missingUnits } from "@/modules/br-mobile/mobile-service";
import { countsInBalance, listItemTransfers } from "@/modules/displays/display-service";
import { computeFinancialPosition } from "@/modules/displays/financial";
import { round2 } from "@/modules/displays/transfer";
import { isHeldByPartner } from "./partner-balance";

/**
 * O que é da Eficaz BR e está com cada pessoa: mercadoria a custo, a caminho a
 * custo e dinheiro a repassar. Preço de venda aparece separado, porque potencial
 * de venda não é patrimônio. O limite usa a mesma conta das fichas.
 */
export async function getPatrimony(tenantId: string, channel: ResellerChannel) {
  const mobile = channel === "MOBILE";
  const [people, items, transit, sales, settlements] = await Promise.all([
    prisma.reseller.findMany({
      where: { tenantId, channel }, orderBy: { name: "asc" },
      select: { id: true, name: true, mobileCode: true, status: true, creditLimit: true },
    }),
    prisma.displayItem.findMany({
      where: { tenantId, quantity: { gt: 0 }, display: { channel, status: { not: "RETIRED" } } },
      select: {
        productId: true, quantity: true, unitPrice: true, transferPrice: true,
        product: { select: { costPrice: true } }, display: { select: { resellerId: true } },
      },
    }),
    prisma.mobileShipmentItem.findMany({
      where: { shipment: { tenantId, reseller: { channel }, status: { in: [...IN_TRANSIT] } } },
      select: {
        quantity: true, receivedQuantity: true, unitPrice: true, transferPrice: true,
        product: { select: { costPrice: true } }, shipment: { select: { resellerId: true } },
      },
    }),
    mobile
      ? []
      : prisma.resellerSale.groupBy({
          by: ["resellerId", "paymentMethod"],
          where: { tenantId, reseller: { channel }, status: "COMPLETED", settlementId: null },
          _sum: { total: true, transferTotal: true },
        }),
    mobile
      ? []
      : prisma.displaySettlement.findMany({
          where: { tenantId, display: { channel }, ...countsInBalance() },
          select: { resellerId: true, netAmount: true, paidAmount: true, dueDate: true, paidAt: true },
        }),
  ]);
  const balances = mobile ? await getOpenBalances(tenantId, people.map((p) => p.id)) : null;

  async function rowOf(resellerId: string | null) {
    const mine = items.filter((i) => i.display.resellerId === resellerId);
    const coming = transit.filter((i) => i.shipment.resellerId === resellerId).map((i) => ({ ...i, quantity: missingUnits(i) }));
    const transfers = await listItemTransfers(prisma, tenantId, resellerId, mine);
    const total = <T extends { quantity: number }>(list: T[], value: (item: T, index: number) => number) =>
      round2(list.reduce((acc, i, index) => acc + i.quantity * value(i, index), 0));
    const consigned = total(mine, (_, index) => transfers[index]);
    const transitTransfer = total(coming, (i) => Number(i.transferPrice));
    let due = balances?.get(resellerId ?? "")?.due ?? 0;
    if (!mobile) {
      const open = sales.filter((s) => s.resellerId === resellerId);
      const position = computeFinancialPosition({
        consigned, creditLimit: null,
        openTransfer: open.reduce((acc, s) => acc + Number(s._sum.transferTotal ?? 0), 0),
        card: open.filter((s) => !isHeldByPartner("DISPLAY", s.paymentMethod)).reduce((acc, s) => acc + Number(s._sum.total ?? 0), 0),
        settlements: settlements
          .filter((s) => s.resellerId === resellerId)
          .map((s) => ({ ...s, netAmount: Number(s.netAmount), paidAmount: Number(s.paidAmount) })),
      });
      due = round2(position.openTransfer + position.pendingSettlements - position.alreadyWithStore);
    }
    return {
      units: mine.reduce((acc, i) => acc + i.quantity, 0),
      cost: total(mine, (i) => Number(i.product.costPrice)),
      retail: total(mine, (i) => Number(i.unitPrice)),
      transitUnits: coming.reduce((acc, i) => acc + i.quantity, 0),
      transitCost: total(coming, (i) => Number(i.product.costPrice)),
      /** Produtos sem custo cadastrado: o valor a custo está incompleto. */
      missingCost: [...mine, ...coming].filter((i) => i.quantity > 0 && Number(i.product.costPrice) <= 0).length,
      toReceive: Math.max(0, due),
      toPay: Math.max(0, -due),
      used: round2(consigned + transitTransfer + Math.max(0, due)),
    };
  }

  const rows = await Promise.all(
    people.map(async (p) => {
      const row = await rowOf(p.id);
      const limit = p.creditLimit === null ? null : Number(p.creditLimit);
      return {
        id: p.id, name: p.name, code: p.mobileCode, status: p.status, limit, ...row,
        available: limit === null ? null : round2(Math.max(0, limit - row.used)),
        level: limitLevel(limit, row.used),
      };
    })
  );
  // Expositor com mercadoria e sem representante: aparece, para nada sumir da soma.
  const unassigned = items.some((i) => i.display.resellerId === null) ? await rowOf(null) : null;
  const all = [...rows, ...(unassigned ? [unassigned] : [])];
  const sum = (key: "units" | "cost" | "retail" | "transitUnits" | "transitCost" | "missingCost" | "toReceive" | "toPay") =>
    round2(all.reduce((acc, r) => acc + r[key], 0));
  return {
    rows: rows.sort((a, b) => b.cost + b.transitCost + b.toReceive - (a.cost + a.transitCost + a.toReceive)),
    unassigned,
    totals: {
      units: sum("units"), cost: sum("cost"), retail: sum("retail"), transitUnits: sum("transitUnits"), transitCost: sum("transitCost"),
      missingCost: sum("missingCost"), toReceive: sum("toReceive"), toPay: sum("toPay"),
    },
  };
}

export type LimitLevel = "NONE" | "OK" | "NEAR" | "OVER";
/** 80% do limite acende o amarelo; passou dele, vermelho. */
export function limitLevel(limit: number | null, used: number): LimitLevel {
  if (limit === null) return "NONE";
  if (used > limit) return "OVER";
  return used >= limit * 0.8 ? "NEAR" : "OK";
}
