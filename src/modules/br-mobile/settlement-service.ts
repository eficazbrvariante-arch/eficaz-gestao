import { prisma } from "@/lib/prisma";
import { ALREADY_DONE, claimOperation } from "@/modules/finance/operation-key";
import { Prisma as PrismaNamespace, type Prisma } from "@/generated/prisma/client";
import { formatBRL } from "@/lib/format";
import { mobileLossSchema, mobileSettlementSchema, paymentReferenceSchema, reasonSchema } from "@/lib/validations/br-mobile";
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
      { timeout: 20_000, maxWait: 10_000 }
    );
    return { ok: true, data };
  } catch (error) {
    if (error instanceof SettlementError) return { ok: false, error: error.message };
    // Dois registros do mesmo número no mesmo instante: o banco aceita só um.
    if (error instanceof PrismaNamespace.PrismaClientKnownRequestError && error.code === "P2002") {
      return { ok: false, error: "Este número de pagamento já foi usado em outra venda." };
    }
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

/** Número já usado em outra venda: o mesmo pagamento não quita duas. */
async function claimReference(tx: Tx, tenantId: string, saleId: string, reference: string) {
  const used = await tx.resellerSale.findUnique({
    where: { tenantId_paymentReference: { tenantId, paymentReference: reference } },
    select: { id: true, number: true, reseller: { select: { name: true } } },
  });
  if (used && used.id !== saleId) {
    throw new SettlementError(`Este número já foi usado na venda nº ${used.number} de ${used.reseller.name}.`);
  }
}

/** A loja achou estas vendas na maquininha. Só marca as que ainda estão abertas. */
export async function confirmMachineSales(
  actor: Actor,
  resellerId: string,
  saleIds: string[],
  /** NSU, autorização ou código do Pix. Só quando é uma venda só. */
  reference?: string
): Promise<Result<{ count: number }>> {
  const parsed = reference?.trim() ? paymentReferenceSchema.safeParse(reference) : null;
  if (parsed && !parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Número inválido." };
  if (parsed && saleIds.length !== 1) return { ok: false, error: "Informe o número em uma venda de cada vez." };
  return locked(actor.tenantId, resellerId, async (tx) => {
    if (parsed) await claimReference(tx, actor.tenantId, saleIds[0], parsed.data);
    const { count } = await tx.resellerSale.updateMany({
      where: { ...uncheckedWhere(actor.tenantId, resellerId), id: { in: saleIds } },
      data: { machineCheckedAt: new Date(), machineCheckedByName: actor.name, ...(parsed && { paymentReference: parsed.data }) },
    });
    if (count === 0) throw new SettlementError("Essas vendas já foram conferidas. Atualize a tela.");
    return { count };
  });
}

/**
 * Não caiu na maquininha: a venda passa para dinheiro, e quem entrega o valor é
 * o motoboy. O ganho dele continua o mesmo. A forma informada na venda fica
 * guardada, com o motivo e quem mudou.
 */
export async function markMachineMissing(
  actor: Actor,
  resellerId: string,
  saleId: string,
  reason: unknown
): Promise<Result<{ number: number; total: number; before: string }>> {
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Escreva o motivo." };
  return locked(actor.tenantId, resellerId, async (tx) => {
    const sale = await tx.resellerSale.findFirst({
      where: { ...uncheckedWhere(actor.tenantId, resellerId), id: saleId },
      select: { number: true, total: true, paymentMethod: true },
    });
    const now = new Date();
    const { count } = await tx.resellerSale.updateMany({
      where: { ...uncheckedWhere(actor.tenantId, resellerId), id: saleId, ...(sale && { paymentMethod: sale.paymentMethod }) },
      data: {
        paymentMethod: "CASH", machineMissing: true, machineCheckedAt: now, machineCheckedByName: actor.name,
        originalPaymentMethod: sale?.paymentMethod, paymentChangeReason: parsed.data, paymentChangedByName: actor.name, paymentChangedAt: now,
      },
    });
    if (!sale || count === 0) throw new SettlementError("Esta venda já foi conferida ou cancelada. Atualize a tela.");
    return { number: sale.number, total: Number(sale.total), before: sale.paymentMethod };
  });
}

/** Vendas que passaram para dinheiro porque não caíram: podem aparecer depois. */
export async function listMissingSales(tenantId: string, resellerId: string, take = 20) {
  const sales = await prisma.resellerSale.findMany({
    where: {
      tenantId, resellerId, reseller: { channel: "MOBILE" }, status: "COMPLETED",
      machineMissing: true, paymentMethod: "CASH", originalPaymentMethod: { not: null }, adjustments: { none: {} },
    },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, number: true, createdAt: true, total: true, originalPaymentMethod: true, paymentChangeReason: true, settlementId: true },
  });
  return sales.map((s) => ({ ...s, total: Number(s.total), settled: !!s.settlementId }));
}

/**
 * O pagamento apareceu depois. Sem acerto ainda: a venda volta à forma original.
 * Já acertada (ele entregou esse valor em dinheiro): a venda fica como está e a
 * loja passa a dever o mesmo valor a ele, para não cobrar duas vezes.
 */
export async function restoreMachinePayment(
  actor: Actor,
  resellerId: string,
  saleId: string,
  input: { reference: unknown; reason: unknown }
): Promise<Result<{ number: number; total: number; credited: boolean }>> {
  const reference = paymentReferenceSchema.safeParse(input.reference);
  if (!reference.success) return { ok: false, error: reference.error.issues[0]?.message ?? "Informe o número do pagamento." };
  const reason = reasonSchema.safeParse(input.reason);
  if (!reason.success) return { ok: false, error: reason.error.issues[0]?.message ?? "Escreva o motivo." };
  const { tenantId } = actor;
  return locked(tenantId, resellerId, async (tx) => {
    const sale = await tx.resellerSale.findFirst({
      where: { id: saleId, tenantId, resellerId, reseller: { channel: "MOBILE" }, status: "COMPLETED", machineMissing: true, paymentMethod: "CASH", adjustments: { none: {} } },
    });
    if (!sale?.originalPaymentMethod) throw new SettlementError("Esta venda não está marcada como não achada. Atualize a tela.");
    await claimReference(tx, tenantId, saleId, reference.data);
    const total = Number(sale.total);
    if (sale.settlementId) {
      await tx.resellerSale.update({ where: { id: saleId }, data: { paymentReference: reference.data } });
      await tx.partnerAdjustment.create({
        data: {
          tenantId, resellerId, saleId, amount: -total, createdById: actor.id, createdByName: actor.name,
          reason: `Venda nº ${sale.number}: o pagamento apareceu depois do acerto. ${reason.data}`,
        },
      });
      return { number: sale.number, total, credited: true };
    }
    await tx.resellerSale.update({
      where: { id: saleId },
      data: {
        paymentMethod: sale.originalPaymentMethod, machineMissing: false, paymentReference: reference.data,
        machineCheckedAt: new Date(), machineCheckedByName: actor.name,
        paymentChangeReason: reason.data, paymentChangedByName: actor.name, paymentChangedAt: new Date(),
      },
    });
    return { number: sale.number, total, credited: false };
  });
}

/** Perda, furto ou avaria: sai da mochila e não volta ao estoque da loja. */
export async function registerMobileLoss(actor: Actor, resellerId: string, input: unknown, requestKey?: string): Promise<Result<{ description: string }>> {
  const parsed = mobileLossSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { productId, type, quantity, chargeReseller, reason } = parsed.data;
  const { tenantId } = actor;
  return locked(tenantId, resellerId, async (tx) => {
    if (!(await claimOperation(tx, tenantId, requestKey))) throw new SettlementError(ALREADY_DONE);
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
    const [adjustments, sales, losses, balance] = await Promise.all([
      tx.partnerAdjustment.findMany({ where: { tenantId, resellerId, settlementId: null }, select: { id: true, amount: true } }),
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
    if (sales.length === 0 && losses.length === 0 && adjustments.length === 0 && balance.due === 0) throw new SettlementError("Não tem nada para acertar.");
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
    const linkedAdjustments = await tx.partnerAdjustment.updateMany({
      where: { id: { in: adjustments.map((a) => a.id) }, settlementId: null },
      data: { settlementId: settlement.id },
    });
    if (linkedAdjustments.count !== adjustments.length) throw new SettlementError("A conta mudou agora. Confira os valores de novo.");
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

/**
 * Desfaz o último acerto que ainda vale. O registro original fica, marcado como
 * desfeito, e o caixa ganha o lançamento contrário: nada é apagado. As vendas,
 * perdas e ajustes voltam a ficar em aberto. Estoque não muda, porque o acerto
 * do motoboy não mexe na mochila.
 */
export async function undoMobileSettlement(
  actor: Actor,
  resellerId: string,
  settlementId: string,
  reason: unknown
): Promise<Result<{ description: string; before: Prisma.InputJsonObject }>> {
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Escreva o motivo." };
  const { tenantId } = actor;
  return locked(tenantId, resellerId, async (tx) => {
    const { displayId, label } = await findPerson(tx, tenantId, resellerId);
    const s = await tx.displaySettlement.findFirst({
      where: { id: settlementId, tenantId, displayId },
      include: {
        pdvSales: { select: { id: true, number: true } }, occurrences: { select: { id: true } }, adjustments: { select: { id: true } },
      },
    });
    if (!s) throw new SettlementError("Acerto não encontrado.");
    if (s.undoneAt) throw new SettlementError("Este acerto já foi desfeito.");
    const newer = await tx.displaySettlement.count({
      where: { tenantId, displayId, undoneAt: null, id: { not: s.id }, createdAt: { gte: s.createdAt } },
    });
    if (newer > 0) throw new SettlementError("Desfaça primeiro o acerto mais novo. Um usa o resultado do outro.");

    const paid = Number(s.paidAmount);
    const amount = Math.abs(paid);
    if (amount > 0) {
      const entry = await tx.displayCashEntry.findFirst({
        where: { tenantId, channel: "MOBILE", settlementId: s.id, type: paid > 0 ? "IN" : "OUT", amount },
      });
      if (!entry) throw new SettlementError("Não achei o lançamento deste acerto no Caixa dos Motoboys. Nada foi mudado.");
      if (paid > 0 && entry.paymentMethod === "CASH") {
        await lockCashBox(tx, tenantId, "MOBILE");
        const inBox = await getCashBoxBalance(tx, tenantId, "MOBILE");
        if (amount > inBox) throw new SettlementError(`O Caixa dos Motoboys só tem ${formatBRL(inBox)}. Este dinheiro já foi retirado.`);
      }
      await tx.displayCashEntry.create({
        data: {
          tenantId, channel: "MOBILE", type: paid > 0 ? "OUT" : "IN", amount, paymentMethod: entry.paymentMethod,
          description: `Acerto desfeito de ${label}: ${parsed.data}`, settlementId: s.id, userId: actor.id, userName: actor.name,
        },
      });
    }
    const marked = await tx.displaySettlement.updateMany({
      where: { id: s.id, undoneAt: null },
      data: { undoneAt: new Date(), undoneByName: actor.name, undoReason: parsed.data },
    });
    if (marked.count !== 1) throw new SettlementError("Este acerto já foi desfeito.");
    const reopen = { where: { settlementId: s.id }, data: { settlementId: null } };
    await tx.resellerSale.updateMany(reopen);
    await tx.displayMovement.updateMany(reopen);
    await tx.displayOccurrence.updateMany(reopen);
    await tx.partnerAdjustment.updateMany(reopen);
    const moved = paid > 0 ? `, ${formatBRL(amount)} saiu do caixa` : paid < 0 ? `, ${formatBRL(amount)} voltou para o caixa` : "";
    return {
      description: `${label}: acerto de ${formatBRL(Number(s.grossAmount))} em vendas desfeito${moved}. ${s.pdvSales.length} venda(s) voltaram a ficar em aberto.`,
      before: {
        settlementId: s.id, netAmount: Number(s.netAmount), paidAmount: paid, createdAt: s.createdAt.toISOString(),
        saleIds: s.pdvSales.map((v) => v.id), lossIds: s.occurrences.map((o) => o.id), adjustmentIds: s.adjustments.map((a) => a.id),
      },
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
      undoneAt: true, undoneByName: true, undoReason: true,
    },
  });
  // Só o mais novo que ainda vale pode ser desfeito: os de antes já entraram nele.
  const newest = rows.find((s) => !s.undoneAt)?.id;
  return rows.map((s) => ({
    id: s.id,
    canUndo: s.id === newest,
    undone: s.undoneAt && { at: s.undoneAt, by: s.undoneByName ?? "", reason: s.undoReason ?? "" },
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
