import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ResellerStatus } from "@/generated/prisma/enums";
import { formatBRL } from "@/lib/format";
import { getOpenBalance } from "@/modules/br-mobile/mobile-sales-service";

/**
 * O que impede encerrar um representante ou motoboy, e o que impede tirar um
 * expositor dele. Encerrar corta o acesso: se sobrar mercadoria ou dinheiro, a
 * loja perde o controle do que ficou com a pessoa.
 */
type Db = Prisma.TransactionClient | typeof prisma;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Acertos com valor a receber ou a devolver. */
async function openSettlements(db: Db, where: Prisma.DisplaySettlementWhereInput) {
  const rows = await db.displaySettlement.findMany({
    where: { ...where, OR: [{ paidAt: null }, { paidAmount: { gt: prisma.displaySettlement.fields.netAmount } }] },
    select: { netAmount: true, paidAmount: true },
  });
  return rows.filter((s) => !s.netAmount.equals(s.paidAmount)).length;
}

export async function getExitPendencies(tenantId: string, resellerId: string, db: Db = prisma): Promise<string[]> {
  const reseller = await db.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { channel: true } });
  if (!reseller) return [];
  const mobile = reseller.channel === "MOBILE";
  const mine = { tenantId, resellerId };
  const [goods, displays, sales, settlements, balance, shipments, disputes] = await Promise.all([
    db.displayItem.aggregate({ where: { tenantId, display: { resellerId } }, _sum: { quantity: true } }),
    mobile ? 0 : db.display.count({ where: { ...mine, status: "INSTALLED" } }),
    db.resellerSale.count({ where: { ...mine, status: "COMPLETED", settlementId: null } }),
    mobile ? 0 : openSettlements(db, { ...mine, display: { channel: "DISPLAY" } }),
    mobile ? getOpenBalance(tenantId, resellerId, db) : null,
    db.mobileShipment.count({ where: { ...mine, status: { in: ["PENDING", "PROBLEM"] } } }),
    db.saleDispute.count({ where: { tenantId, sale: { resellerId }, resolvedAt: null } }),
  ]);
  const units = goods._sum.quantity ?? 0;
  const due = balance?.due ?? 0;
  return [
    units > 0 && `${units} un. de mercadoria com ele`,
    displays > 0 && plural(displays, "expositor ainda no ponto", "expositores ainda no ponto"),
    sales > 0 && plural(sales, "venda sem acerto", "vendas sem acerto"),
    settlements > 0 && plural(settlements, "acerto em aberto", "acertos em aberto"),
    due > 0 && `ele deve ${formatBRL(due)}`,
    due < 0 && `a loja deve ${formatBRL(-due)} a ele`,
    shipments > 0 && plural(shipments, "envio sem conclusão", "envios sem conclusão"),
    disputes > 0 && plural(disputes, "estorno ou contestação em aberto", "estornos ou contestações em aberto"),
  ].filter((text): text is string => !!text);
}

/** Só a passagem para "Encerrado" exige a conta zerada. */
export async function statusChangeError(tenantId: string, resellerId: string, before: ResellerStatus, after: ResellerStatus, db: Db = prisma) {
  if (after !== "INACTIVE" || before === "INACTIVE") return null;
  const pendencies = await getExitPendencies(tenantId, resellerId, db);
  return pendencies.length > 0
    ? `Ainda não dá para encerrar: ${pendencies.join(", ")}. Use "Em encerramento" até resolver.`
    : null;
}

/** Expositor com conta aberta não troca de representante nem é aposentado: a dívida ficaria sem dono. */
export async function displayAccountError(tenantId: string, displayId: string, db: Db = prisma) {
  const [sales, settlements] = await Promise.all([
    db.resellerSale.count({ where: { tenantId, displayId, status: "COMPLETED", settlementId: null } }),
    openSettlements(db, { tenantId, displayId }),
  ]);
  if (sales === 0 && settlements === 0) return null;
  const parts = [
    sales > 0 && plural(sales, "venda sem acerto", "vendas sem acerto"),
    settlements > 0 && plural(settlements, "acerto em aberto", "acertos em aberto"),
  ].filter(Boolean);
  return `Feche a conta deste expositor antes: ${parts.join(" e ")}.`;
}
