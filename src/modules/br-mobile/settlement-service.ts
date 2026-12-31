import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { formatBRL } from "@/lib/format";
import { mobileLossSchema, mobileSettlementSchema } from "@/lib/validations/br-mobile";
import { getCashBoxBalance, lockCashBox } from "@/modules/displays/display-cash-service";
import { resolveItemTransfers } from "@/modules/displays/display-service";
import { occurrenceCharge, OCCURRENCE_LABELS } from "@/modules/displays/occurrences";
import { round2 } from "@/modules/displays/transfer";
import { computeMobileBalance } from "./mobile-balance";
import { getOpenBalance } from "./mobile-sales-service";

/**
 * Acerto da loja com o motoboy: conferir o Pix e o cartão na maquininha,
 * registrar perdas e trocar o dinheiro. Tudo do mesmo motoboy passa por uma
 * trava, então dois acertos (ou acerto e conferência) nunca se atropelam.
 */

type Tx = Prisma.TransactionClient;
type Actor = { id: string; name: string; tenantId: string };
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

class SettlementError extends Error {}

const MACHINE = ["PIX", "DEBIT", "CREDIT"] as const;

async function locked<T>(tenantId: string, resellerId: string, fn: (tx: Tx) => Promise<T>): Promise<Result<T>> {
  try {
    const data = await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`br-mobile-settle:${tenantId}:${resellerId}`}))`;
        return fn(tx);
      },
      { timeout: 20_000 }
    );
    return { ok: true, data };
  } catch (error) {
    if (error instanceof SettlementError) return { ok: false, error: error.message };
    throw error;
  }
}

async function findPerson(tx: Tx, tenantId: string, resellerId: string) {
  const person = await tx.reseller.findFirst({
    where: { id: resellerId, tenantId, channel: "MOBILE" },
    select: { name: true, mobileCode: true, displays: { where: { channel: "MOBILE" }, select: { id: true }, take: 1 } },
  });
  const displayId = person?.displays[0]?.id;
  if (!person || !displayId) throw new SettlementError("Motoboy não encontrado.");
  return { displayId, label: `${person.mobileCode} — ${person.name}` };
}

/** Pix e cartão em aberto que a loja ainda não achou na maquininha. */
const uncheckedWhere = (tenantId: string, resellerId: string) =>
  ({
    tenantId,
    resellerId,
    reseller: { channel: "MOBILE" },
    status: "COMPLETED",
    settlementId: null,
    machineCheckedAt: null,
    paymentMethod: { in: [...MACHINE] },
  }) satisfies Prisma.ResellerSaleWhereInput;

export async function listUncheckedSales(tenantId: string, resellerId: string) {
  const sales = await prisma.resellerSale.findMany({
    where: uncheckedWhere(tenantId, resellerId),
    orderBy: { createdAt: "asc" },
    select: { id: true, number: true, createdAt: true, paymentMethod: true, total: true, items: { select: { name: true, quantity: true } } },
  });
  return sales.map((s) => ({
    ...s,
    total: Number(s.total),
    items: s.items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
  }));
}

/** A loja achou estas vendas na maquininha. Só marca as que ainda estão abertas. */
export async function confirmMachineSales(actor: Actor, resellerId: string, saleIds: string[]): Promise<Result<{ count: number }>> {
  return locked(actor.tenantId, resellerId, async (tx) => {
    const { count } = await tx.resellerSale.updateMany({
      where: { ...uncheckedWhere(actor.tenantId, resellerId), id: { in: saleIds } },
      data: { machineCheckedAt: new Date(), machineCheckedByName: actor.name },
    });
    if (count === 0) throw new SettlementError("Essas vendas já foram conferidas. Atualize a tela.");
    return { count };
  });
}

/**
 * Não caiu na maquininha: a venda passa para dinheiro, e quem entrega o valor
 * é o motoboy. O ganho dele continua o mesmo.
 */
export async function markMachineMissing(
  actor: Actor,
  resellerId: string,
  saleId: string
): Promise<Result<{ number: number; total: number }>> {
  return locked(actor.tenantId, resellerId, async (tx) => {
    const { count } = await tx.resellerSale.updateMany({
      where: { ...uncheckedWhere(actor.tenantId, resellerId), id: saleId },
      data: { paymentMethod: "CASH", machineMissing: true, machineCheckedAt: new Date(), machineCheckedByName: actor.name },
    });
    if (count === 0) throw new SettlementError("Esta venda já foi conferida ou cancelada. Atualize a tela.");
    const sale = await tx.resellerSale.findUniqueOrThrow({ where: { id: saleId }, select: { number: true, total: true } });
    return { number: sale.number, total: Number(sale.total) };
  });
}

/** Perda, furto ou avaria: sai da mochila e não volta ao estoque da loja. */
export async function registerMobileLoss(actor: Actor, resellerId: string, input: unknown): Promise<Result<{ description: string }>> {
  const parsed = mobileLossSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { productId, type, quantity, chargeReseller, reason } = parsed.data;
  const { tenantId } = actor;
  return locked(tenantId, resellerId, async (tx) => {
    const { displayId, label } = await findPerson(tx, tenantId, resellerId);
    const item = await tx.displayItem.findUnique({
      where: { displayId_productId: { displayId, productId } },
      include: { product: { select: { name: true, costPrice: true } } },
    });
    if (!item) throw new SettlementError("Este produto não está na mochila.");
    const moved = await tx.displayItem.updateMany({
      where: { id: item.id, quantity: { gte: quantity } },
      data: { quantity: { decrement: quantity } },
    });
    if (moved.count === 0) throw new SettlementError(`A mochila só tem ${item.quantity} un. deste produto.`);

    const unitPrice = Number(item.unitPrice);
    const transferPrice = (await resolveItemTransfers(tx, tenantId, resellerId, [item])).get(productId) ?? unitPrice;
    const line = { productId, quantity, unitPrice, transferPrice, costPrice: Number(item.product.costPrice) };
    const { charged, chargedToReseller } = occurrenceCharge({ ...line, type, chargeReseller });
    await tx.displayOccurrence.create({
      data: { tenantId, displayId, type, ...line, chargedToReseller, chargedAmount: charged, reason, userId: actor.id },
    });
    await tx.displayMovement.create({ data: { tenantId, displayId, type: "LOSS", ...line, userId: actor.id } });
    return {
      description: `${label}: ${quantity}x ${item.product.name} (${OCCURRENCE_LABELS[type]}), ${charged > 0 ? `cobrado ${formatBRL(charged)}` : "por conta da loja"}. ${reason}`,
    };
  });
}

/**
 * Fecha a conta: liga as vendas e perdas abertas a um acerto e lança no Caixa
 * dos Motoboys o que trocou de mão. `netAmount` e `paidAmount` têm sinal:
 * positivo = ele entrega; negativo = a loja paga. A diferença fica para o próximo.
 */
export async function settleMobile(actor: Actor, resellerId: string, input: unknown): Promise<Result<{ id: string; rest: number; description: string }>> {
  const parsed = mobileSettlementSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { paymentMethod, expectedDue, notes } = parsed.data;
  const amount = round2(parsed.data.amount);
  const { tenantId } = actor;

  return locked(tenantId, resellerId, async (tx) => {
    const { displayId, label } = await findPerson(tx, tenantId, resellerId);
    if ((await tx.resellerSale.count({ where: uncheckedWhere(tenantId, resellerId) })) > 0) {
      throw new SettlementError("Confira primeiro o Pix e o cartão na maquininha.");
    }
    const [sales, losses, balance] = await Promise.all([
      tx.resellerSale.findMany({
        where: { tenantId, resellerId, displayId, status: "COMPLETED", settlementId: null },
        select: { id: true, total: true, transferTotal: true, itemsCount: true, paymentMethod: true, machineCheckedAt: true },
      }),
      tx.displayOccurrence.findMany({
        where: { tenantId, displayId, settlementId: null },
        select: { id: true, chargedToReseller: true, chargedAmount: true, quantity: true, costPrice: true },
      }),
      getOpenBalance(tenantId, resellerId, tx),
    ]);
    if (sales.length === 0 && losses.length === 0 && balance.due === 0) throw new SettlementError("Não tem nada para acertar.");
    // Refaz a conta só com o que vai ser ligado: venda que entrou neste segundo não passa sem conta nem sem conferência.
    const own = computeMobileBalance(
      sales.map((s) => ({ paymentMethod: s.paymentMethod, total: Number(s.total), transferTotal: Number(s.transferTotal) })),
      { losses: losses.reduce((acc, l) => acc + Number(l.chargedAmount), 0), previous: balance.previous }
    );
    const surprise = own.due !== balance.due || sales.some((s) => s.paymentMethod !== "CASH" && !s.machineCheckedAt);
    if (surprise || balance.due !== round2(expectedDue)) throw new SettlementError("A conta mudou agora. Confira os valores de novo.");
    const size = Math.abs(balance.due);
    if (amount > size) throw new SettlementError(`O valor passa do que falta acertar (${formatBRL(size)}).`);
    if (size > 0 && amount === 0) throw new SettlementError("Informe o valor.");

    const paid = balance.due < 0 ? -amount : amount;
    if (paid < 0 && paymentMethod === "CASH") {
      await lockCashBox(tx, tenantId, "MOBILE");
      const inBox = await getCashBoxBalance(tx, tenantId, "MOBILE");
      if (amount > inBox) {
        throw new SettlementError(`O Caixa dos Motoboys só tem ${formatBRL(inBox)}. Pague no Pix ou coloque dinheiro no caixa.`);
      }
    }

    const now = new Date();
    const settlement = await tx.displaySettlement.create({
      data: {
        tenantId, displayId, resellerId,
        grossAmount: round2(sales.reduce((acc, s) => acc + Number(s.total), 0)),
        commissionPercent: 0,
        commissionAmount: balance.gain,
        netAmount: balance.due,
        paidAmount: paid,
        itemsSold: sales.reduce((acc, s) => acc + s.itemsCount, 0),
        lossesCharged: balance.losses,
        lossesAbsorbed: round2(losses.filter((l) => !l.chargedToReseller).reduce((acc, l) => acc + l.quantity * Number(l.costPrice ?? 0), 0)),
        paymentMethod: amount > 0 ? paymentMethod : null,
        // Sempre fechado: o que faltar vai para a conta seguinte, não vira outra dívida.
        paidAt: now,
        createdAt: now,
        notes: notes || null,
        userId: actor.id,
      },
      select: { id: true },
    });
    const saleIds = sales.map((s) => s.id);
    const linkedSales = await tx.resellerSale.updateMany({
      where: { id: { in: saleIds }, settlementId: null, status: "COMPLETED" },
      data: { settlementId: settlement.id },
    });
    // Venda cancelada no meio: desfaz tudo, a conta não fecha com valor velho.
    if (linkedSales.count !== sales.length) throw new SettlementError("Uma venda mudou agora. Confira os valores de novo.");
    await tx.displayMovement.updateMany({
      where: { resellerSaleId: { in: saleIds }, type: "SOLD", settlementId: null },
      data: { settlementId: settlement.id },
    });
    await tx.displayOccurrence.updateMany({ where: { id: { in: losses.map((l) => l.id) } }, data: { settlementId: settlement.id } });
    if (amount > 0) {
      await tx.displayCashEntry.create({
        data: {
          tenantId, channel: "MOBILE", type: paid > 0 ? "IN" : "OUT", amount, paymentMethod,
          description: paid > 0 ? `Acerto recebido de ${label}` : `Ganho pago a ${label}`,
          settlementId: settlement.id, userId: actor.id, userName: actor.name,
        },
      });
    }
    const rest = round2(balance.due - paid);
    const how = paymentMethod === "CASH" ? "dinheiro" : "Pix";
    return {
      id: settlement.id,
      rest,
      description:
        `${label}: ` +
        (amount === 0 ? "conta zerada" : paid > 0 ? `entregou ${formatBRL(amount)} em ${how}` : `recebeu ${formatBRL(amount)} em ${how}`) +
        (rest > 0 ? `, ainda deve ${formatBRL(rest)}` : rest < 0 ? `, a loja ainda deve ${formatBRL(-rest)}` : ""),
    };
  });
}

/** Acertos feitos, com sinal: `paid` positivo = ele entregou; negativo = a loja pagou. */
export async function listMobileSettlements(tenantId: string, resellerId: string, take = 20) {
  const rows = await prisma.displaySettlement.findMany({
    where: { tenantId, display: { channel: "MOBILE", resellerId } },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true, createdAt: true, grossAmount: true, commissionAmount: true, netAmount: true, paidAmount: true,
      lossesCharged: true, paymentMethod: true, notes: true, user: { select: { name: true } },
    },
  });
  return rows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    sold: Number(s.grossAmount),
    gain: Number(s.commissionAmount),
    losses: Number(s.lossesCharged),
    paid: Number(s.paidAmount),
    rest: round2(Number(s.netAmount) - Number(s.paidAmount)),
    paymentMethod: s.paymentMethod,
    notes: s.notes,
    userName: s.user.name,
  }));
}

export async function listMobileLosses(tenantId: string, resellerId: string, take = 20) {
  const rows = await prisma.displayOccurrence.findMany({
    where: { tenantId, display: { channel: "MOBILE", resellerId } },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, createdAt: true, type: true, quantity: true, chargedAmount: true, reason: true, settlementId: true, product: { select: { name: true } } },
  });
  return rows.map((l) => ({
    id: l.id, createdAt: l.createdAt, label: OCCURRENCE_LABELS[l.type], quantity: l.quantity,
    name: l.product.name, charged: Number(l.chargedAmount), reason: l.reason, settled: !!l.settlementId,
  }));
}
