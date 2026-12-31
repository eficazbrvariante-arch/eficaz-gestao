import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethod } from "@/generated/prisma/enums";
import { formatBRL } from "@/lib/format";
import { getCashBoxBalance, lockCashBox } from "./display-cash-service";
import { round2 } from "./transfer";

/**
 * Histórico do expositor e "Desfazer" (pedido do dono, 30/12/2026).
 *
 * Desfazer volta tudo o que a ação mudou, na mesma transação, e deixa escrito na
 * auditoria. Acerto e recebimento só se desfazem do mais novo para o mais antigo:
 * um usa o resultado do outro. O Caixa dos Expositores nunca perde lançamento:
 * o recebimento desfeito entra como retirada, e a comissão desfeita como entrada.
 */

type Tx = Prisma.TransactionClient;
type Actor = { id: string; name: string; tenantId: string };
export type UndoTarget = { kind: "SETTLEMENT" | "RECEIPT" | "MOVEMENT"; id: string };
export type UndoResult = { ok: true; description: string } | { ok: false; error: string };

export type DisplayHistoryEntry = {
  key: string;
  at: Date;
  who: string;
  title: string;
  detail: string;
  undone?: boolean;
  undo?: UndoTarget & { confirm: string };
};

class UndoError extends Error {}

/** Mesma observação que o acerto grava ao abater o cartão da máquina da loja. */
export const CARD_PAYMENT_NOTE = "Vendas no cartão, já recebidas na máquina da Eficaz BR";
/** Saldo a favor dele que passou de um acerto para o seguinte. */
export const CREDIT_PAYMENT_NOTE = "Saldo a favor do expositor, usado no acerto seguinte";
/** Parcelas que o próprio acerto grava: não são recebimento e voltam junto com ele. */
const AUTO_NOTES = [CARD_PAYMENT_NOTE, CREDIT_PAYMENT_NOTE];
const UNDO_ACTION = "display.undo";
const METHOD: Partial<Record<PaymentMethod, string>> = { CASH: "dinheiro", PIX: "Pix", DEBIT: "débito", CREDIT: "crédito" };
const methodLabel = (method: PaymentMethod) => METHOD[method] ?? "outra forma";

type Payment = { id: string; settlementId: string; amount: number; paymentMethod: PaymentMethod; userId: string | null; userName: string; cashMovementId: string | null; at: Date };
export type Receipt = { id: string; at: Date; amount: number; method: PaymentMethod; userId: string | null; userName: string; payments: Payment[] };

/** Um recebimento pode quitar vários acertos: junta as parcelas gravadas de uma vez só. */
export function groupReceipts(payments: Payment[]): Receipt[] {
  const receipts: Receipt[] = [];
  for (const p of [...payments].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const last = receipts[receipts.length - 1];
    const together =
      last &&
      last.userId === p.userId &&
      last.method === p.paymentMethod &&
      last.amount < 0 === p.amount < 0 &&
      p.at.getTime() - last.at.getTime() <= 5_000 &&
      last.payments.every((other) => other.settlementId !== p.settlementId);
    if (together) {
      last.payments.push(p);
      last.amount = round2(last.amount + p.amount);
    } else {
      receipts.push({ id: p.id, at: p.at, amount: p.amount, method: p.paymentMethod, userId: p.userId, userName: p.userName, payments: [p] });
    }
  }
  return receipts.reverse();
}

async function listReceipts(db: Tx, tenantId: string, displayId: string) {
  const rows = await db.settlementPayment.findMany({
    where: { tenantId, settlement: { displayId }, OR: [{ notes: null }, { notes: { notIn: AUTO_NOTES } }] },
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return groupReceipts(
    rows.map((p) => ({
      id: p.id, settlementId: p.settlementId, amount: Number(p.amount), paymentMethod: p.paymentMethod,
      userId: p.userId, userName: p.user?.name ?? "—", cashMovementId: p.cashMovementId, at: p.createdAt,
    }))
  );
}

export async function getDisplayHistory(tenantId: string, displayId: string): Promise<DisplayHistoryEntry[]> {
  const [settlements, receipts, movements, audits] = await Promise.all([
    prisma.displaySettlement.findMany({
      where: { tenantId, displayId },
      orderBy: { createdAt: "desc" },
      take: 40,
      include: { user: { select: { name: true } }, _count: { select: { pdvSales: true } } },
    }),
    listReceipts(prisma, tenantId, displayId),
    prisma.displayMovement.findMany({
      where: { tenantId, displayId, type: { in: ["LOAD", "RETURN"] }, settlementId: null },
      orderBy: { createdAt: "desc" },
      take: 60,
      include: { product: { select: { name: true } }, user: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      where: { tenantId, entity: "display", entityId: displayId, action: { in: [UNDO_ACTION, "display.item_price", "display.min_quantity"] } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);

  const newest = Math.max(settlements[0]?.createdAt.getTime() ?? 0, receipts[0]?.at.getTime() ?? 0);
  const entries: DisplayHistoryEntry[] = [
    ...settlements.map((s) => {
      const net = Number(s.netAmount);
      return {
        key: `s-${s.id}`,
        at: s.createdAt,
        who: s.user.name,
        title: "Acerto registrado",
        detail: `${s._count.pdvSales} ${s._count.pdvSales === 1 ? "venda" : "vendas"} do portal · ${s.itemsSold} un. · vendido ${formatBRL(Number(s.grossAmount))} · parte da Eficaz BR ${formatBRL(net)}`,
        ...(s.createdAt.getTime() === newest && {
          undo: {
            kind: "SETTLEMENT" as const,
            id: s.id,
            confirm: `Desfazer este acerto? As ${s._count.pdvSales} vendas voltam a ficar “sem acerto” e a contagem de mercadoria volta como estava.`,
          },
        }),
      };
    }),
    ...receipts.map((r) => ({
      key: `r-${r.id}`,
      at: r.at,
      who: r.userName,
      title: r.amount < 0 ? "Comissão paga" : "Valor recebido",
      detail: `${formatBRL(Math.abs(r.amount))} em ${methodLabel(r.method)}`,
      ...(r.at.getTime() === newest && {
        undo: {
          kind: "RECEIPT" as const,
          id: r.id,
          confirm:
            r.amount < 0
              ? `Desfazer este pagamento? ${formatBRL(-r.amount)} em ${methodLabel(r.method)} volta para o Caixa dos Expositores e a Eficaz BR volta a dever ao expositor.`
              : `Desfazer este recebimento? ${formatBRL(r.amount)} em ${methodLabel(r.method)} sai do Caixa dos Expositores e a conta dele volta como estava.`,
        },
      }),
    })),
    ...movements.map((m) => {
      const what = `${m.quantity}x ${m.product.name}`;
      const load = m.type === "LOAD";
      return {
        key: `m-${m.id}`,
        at: m.createdAt,
        who: m.user?.name ?? "Representante (portal)",
        title: load ? "Carga enviada" : "Mercadoria recolhida",
        detail: what,
        // Carga de pedido de reposição mexe também no pedido: volta por "Recolher".
        ...(!m.restockRequestId && {
          undo: {
            kind: "MOVEMENT" as const,
            id: m.id,
            confirm: load ? `Desfazer esta carga? ${what} volta para o estoque da loja.` : `Desfazer o recolhimento? ${what} volta para o expositor.`,
          },
        }),
      };
    }),
    ...audits.map((a) => ({
      key: `a-${a.id}`,
      at: a.createdAt,
      who: a.userName,
      title: a.action === UNDO_ACTION ? "Desfeito" : a.action === "display.item_price" ? "Preço alterado" : "Estoque mínimo alterado",
      detail: a.description,
      undone: a.action === UNDO_ACTION,
    })),
  ];
  return entries.sort((a, b) => b.at.getTime() - a.at.getTime());
}

export async function undoDisplayActivity(actor: Actor, displayId: string, target: UndoTarget): Promise<UndoResult> {
  try {
    const description = await prisma.$transaction(
      async (tx) => {
        // Uma ação por vez neste expositor (mesma trava do recebimento).
        await tx.$queryRaw`SELECT id FROM "displays" WHERE id = ${displayId} AND "tenantId" = ${actor.tenantId} FOR UPDATE`;
        const display = await tx.display.findFirst({ where: { id: displayId, tenantId: actor.tenantId, channel: "DISPLAY" }, select: { id: true, code: true, status: true } });
        if (!display) throw new UndoError("Expositor não encontrado.");
        if (display.status === "RETIRED") throw new UndoError("Este expositor está aposentado. Reative antes de desfazer.");
        const run = { SETTLEMENT: undoSettlement, RECEIPT: undoReceipt, MOVEMENT: undoMovement }[target.kind];
        const before = target.kind === "SETTLEMENT" ? await settlementSnapshot(tx, actor.tenantId, target.id) : undefined;
        const text = await run(tx, actor, display, target.id);
        await tx.auditLog.create({
          data: {
            before,
            tenantId: actor.tenantId, userId: actor.id, userName: actor.name,
            action: UNDO_ACTION, entity: "display", entityId: display.id, description: text,
          },
        });
        return text;
      },
      { timeout: 20_000, maxWait: 10_000 }
    );
    return { ok: true, description };
  } catch (error) {
    if (error instanceof UndoError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Cópia do acerto original, com vendas, parcelas e ocorrências: o registro nunca se perde. */
async function settlementSnapshot(tx: Tx, tenantId: string, id: string) {
  const s = await tx.displaySettlement.findFirst({
    where: { id, tenantId },
    include: {
      payments: true,
      occurrences: { omit: { responsible: true } },
      pdvSales: { select: { id: true, number: true, total: true, transferTotal: true, paymentMethod: true } },
    },
  });
  return s ? (JSON.parse(JSON.stringify(s)) as Prisma.InputJsonObject) : undefined;
}

type DisplayRef = { id: string; code: string };

const CHANGED = "Este registro mudou agora há pouco. Atualize a tela.";
const NEWEST_FIRST = "Desfaça primeiro o que foi feito depois disso.";

/** Tira um valor já abatido de um acerto, que volta a ficar em aberto se faltar. */
async function takeBack(tx: Tx, payment: { id: string; settlementId: string; amount: number }) {
  const removed = await tx.settlementPayment.deleteMany({ where: { id: payment.id } });
  if (removed.count !== 1) throw new UndoError(CHANGED);
  const after = await tx.displaySettlement.update({
    where: { id: payment.settlementId },
    data: { paidAmount: { decrement: payment.amount } },
    select: { netAmount: true, paidAmount: true },
  });
  if (Number(after.paidAmount) < Number(after.netAmount)) {
    await tx.displaySettlement.update({ where: { id: payment.settlementId }, data: { paidAt: null, paymentMethod: null } });
  }
}

async function giveToDisplay(tx: Tx, displayId: string, productId: string, quantity: number) {
  const back = await tx.displayItem.updateMany({ where: { displayId, productId }, data: { quantity: { increment: quantity } } });
  if (back.count !== 1) throw new UndoError("O produto não está mais ligado a este expositor.");
}

async function takeFromStore(tx: Tx, actor: Actor, item: { productId: string; name: string; quantity: number }, reason: string) {
  const taken = await tx.product.updateMany({
    where: { id: item.productId, tenantId: actor.tenantId, stockQty: { gte: item.quantity } },
    data: { stockQty: { decrement: item.quantity } },
  });
  if (taken.count !== 1) throw new UndoError(`A loja não tem mais ${item.quantity} un. de ${item.name} para devolver ao expositor.`);
  await tx.stockMovement.create({
    data: { tenantId: actor.tenantId, productId: item.productId, type: "OUT", quantity: item.quantity, reason, userId: actor.id },
  });
}

async function undoSettlement(tx: Tx, actor: Actor, display: DisplayRef, id: string) {
  const { tenantId } = actor;
  const s = await tx.displaySettlement.findFirst({
    where: { id, tenantId, displayId: display.id },
    include: {
      occurrences: { include: { product: { select: { name: true } } } },
      pdvSales: { select: { id: true, number: true, total: true, paymentMethod: true } },
    },
  });
  if (!s) throw new UndoError("Este acerto já foi desfeito.");
  const [newer, receipts, olderCount] = await Promise.all([
    tx.displaySettlement.count({ where: { tenantId, displayId: display.id, id: { not: id }, createdAt: { gte: s.createdAt } } }),
    listReceipts(tx, tenantId, display.id),
    tx.displaySettlement.count({ where: { tenantId, displayId: display.id, createdAt: { lt: s.createdAt } } }),
  ]);
  const paidAfter = receipts.some((r) => r.at >= s.createdAt || r.payments.some((p) => p.settlementId === id));
  if (newer > 0 || paidAfter) throw new UndoError(NEWEST_FIRST);
  if (s.cashMovementId) throw new UndoError("Este acerto entrou no caixa da loja. Não dá para desfazer por aqui.");
  const unregistered = s.occurrences.filter((o) => o.type === "UNREGISTERED_SALE").reduce((acc, o) => acc + o.quantity, 0);
  if (unregistered !== s.unregisteredItems) throw new UndoError("Este acerto é antigo e não guardou os detalhes para desfazer.");

  // O cartão das vendas e o saldo anterior abateram este acerto; o cartão que sobrou, os mais antigos: devolve cada parte.
  const cardTotal = round2(s.pdvSales.filter((v) => v.paymentMethod === "DEBIT" || v.paymentMethod === "CREDIT").reduce((acc, v) => acc + Number(v.total), 0));
  const autoPayments = (
    await tx.settlementPayment.findMany({
      where: {
        tenantId, notes: { in: AUTO_NOTES }, settlement: { displayId: display.id },
        OR: [{ settlementId: id }, ...(olderCount > 0 ? [{ createdAt: { gte: s.createdAt } }] : [])],
      },
    })
  ).map((p) => ({ id: p.id, settlementId: p.settlementId, amount: Number(p.amount), notes: p.notes }));
  const cardPaid = round2(autoPayments.filter((p) => p.notes === CARD_PAYMENT_NOTE).reduce((acc, p) => acc + p.amount, 0));
  if (cardPaid > cardTotal || (cardPaid < cardTotal && !s.notes?.includes("Cartão passou do que ele devia"))) {
    throw new UndoError("Não consegui separar o cartão deste acerto com segurança. Nada foi mudado.");
  }
  for (const p of autoPayments) await takeBack(tx, p);

  for (const o of s.occurrences) {
    if (o.type === "RETURNED") {
      await takeFromStore(tx, actor, { productId: o.productId, name: o.product.name, quantity: o.quantity }, `Acerto desfeito no expositor ${display.code}`);
    }
    await giveToDisplay(tx, display.id, o.productId, o.quantity);
  }
  await tx.displayOccurrence.deleteMany({ where: { settlementId: id } });
  // Movimentos que o próprio acerto criou somem; os das vendas do portal continuam.
  await tx.displayMovement.deleteMany({ where: { settlementId: id, resellerSaleId: null } });
  await tx.displayMovement.updateMany({ where: { settlementId: id }, data: { settlementId: null } });
  await tx.resellerSale.updateMany({ where: { settlementId: id }, data: { settlementId: null } });
  const removed = await tx.displaySettlement.deleteMany({ where: { id, paidAmount: round2(Number(s.paidAmount) - autoPayments.filter((p) => p.settlementId === id).reduce((acc, p) => acc + p.amount, 0)) } });
  if (removed.count !== 1) throw new UndoError(CHANGED);

  const sales = s.pdvSales.map((v) => v.number).sort((a, b) => a - b).join(", ");
  const items = s.occurrences.map((o) => `${o.quantity}x ${o.product.name}`).join(", ");
  return `Acerto de ${formatBRL(Number(s.grossAmount))} (parte da Eficaz BR ${formatBRL(Number(s.netAmount))}) desfeito${sales ? `. Vendas nº ${sales} voltaram a ficar sem acerto` : ""}${items ? `. Voltou para o expositor: ${items}` : ""}.`;
}

async function undoReceipt(tx: Tx, actor: Actor, display: DisplayRef, id: string) {
  const { tenantId } = actor;
  const receipts = await listReceipts(tx, tenantId, display.id);
  const receipt = receipts.find((r) => r.id === id);
  if (!receipt) throw new UndoError("Este recebimento já foi desfeito.");
  const newer = await tx.displaySettlement.count({ where: { tenantId, displayId: display.id, createdAt: { gt: receipt.at } } });
  if (receipts[0].id !== id || newer > 0) throw new UndoError(NEWEST_FIRST);

  const payout = receipt.amount < 0;
  const amount = Math.abs(receipt.amount);
  // Só desfaz o que passou pelo Caixa dos Expositores com este mesmo valor.
  const entry = receipt.userId
    ? await tx.displayCashEntry.findFirst({
        where: {
          tenantId, channel: "DISPLAY", type: payout ? "OUT" : "IN", amount, paymentMethod: receipt.method, userId: receipt.userId,
          createdAt: { gte: new Date(receipt.at.getTime() - 60_000), lte: new Date(receipt.at.getTime() + 60_000) },
        },
      })
    : null;
  if (!entry || receipt.payments.some((p) => p.cashMovementId)) {
    throw new UndoError("Este valor não passou pelo Caixa dos Expositores. Não dá para desfazer por aqui.");
  }
  if (receipt.method === "CASH" && !payout) {
    // Mesma trava das retiradas: o caixa não fica negativo.
    await lockCashBox(tx, tenantId, "DISPLAY");
    const balance = await getCashBoxBalance(tx, tenantId, "DISPLAY");
    if (receipt.amount > balance) {
      throw new UndoError(`O Caixa dos Expositores só tem ${formatBRL(balance)}. Este dinheiro já foi retirado.`);
    }
  }
  for (const p of receipt.payments) await takeBack(tx, p);
  await tx.displayCashEntry.create({
    data: {
      tenantId, channel: "DISPLAY", type: payout ? "IN" : "OUT", amount, paymentMethod: receipt.method,
      description: `${payout ? "Comissão desfeita" : "Recebimento desfeito"}: expositor ${display.code}`, settlementId: null, userId: actor.id, userName: actor.name,
    },
  });
  return payout
    ? `Comissão de ${formatBRL(amount)} em ${methodLabel(receipt.method)} desfeita. A Eficaz BR voltou a dever ao expositor.`
    : `Recebimento de ${formatBRL(amount)} em ${methodLabel(receipt.method)} desfeito. A conta do expositor voltou como estava.`;
}

async function undoMovement(tx: Tx, actor: Actor, display: DisplayRef, id: string) {
  const m = await tx.displayMovement.findFirst({
    where: { id, tenantId: actor.tenantId, displayId: display.id, type: { in: ["LOAD", "RETURN"] }, settlementId: null },
    include: { product: { select: { name: true } } },
  });
  if (!m) throw new UndoError("Esta movimentação já foi desfeita.");
  if (m.restockRequestId) throw new UndoError("Esta carga atendeu um pedido de reposição. Use “Recolher” no produto.");
  // Apaga primeiro: dois cliques não desfazem duas vezes.
  const removed = await tx.displayMovement.deleteMany({ where: { id } });
  if (removed.count !== 1) throw new UndoError("Esta movimentação já foi desfeita.");
  const what = `${m.quantity}x ${m.product.name}`;
  if (m.type === "RETURN") {
    await takeFromStore(tx, actor, { productId: m.productId, name: m.product.name, quantity: m.quantity }, `Recolhimento desfeito no expositor ${display.code}`);
    await giveToDisplay(tx, display.id, m.productId, m.quantity);
    return `Recolhimento de ${what} desfeito. Voltou para o expositor.`;
  }
  const taken = await tx.displayItem.updateMany({
    where: { displayId: display.id, productId: m.productId, quantity: { gte: m.quantity } },
    data: { quantity: { decrement: m.quantity } },
  });
  if (taken.count !== 1) throw new UndoError(`O expositor não tem mais ${m.quantity} un. deste produto: parte já foi vendida ou recolhida.`);
  await tx.product.update({ where: { id: m.productId }, data: { stockQty: { increment: m.quantity } } });
  await tx.stockMovement.create({
    data: { tenantId: actor.tenantId, productId: m.productId, type: "IN", quantity: m.quantity, reason: `Carga desfeita no expositor ${display.code}`, userId: actor.id },
  });
  return `Carga de ${what} desfeita. Voltou para o estoque da loja.`;
}
