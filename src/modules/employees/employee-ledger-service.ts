import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { formatBRL } from "@/lib/format";
import {
  EMPLOYEE_LEDGER_TYPE_LABELS,
  EMPLOYEE_PURCHASE_DISCOUNT_PERCENT,
  employeePurchaseNetAmount,
  type CreateEmployeeLedgerEntryInput,
  type EmployeeLedgerTypeValue,
} from "@/lib/validations/employee-ledger";

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export type EmployeeLedgerResult = { ok: true; id: string } | { ok: false; error: string };

export type CreateEmployeeLedgerResult =
  | { ok: true; id: string; amount: number }
  | { ok: false; error: string };

/**
 * Em Compra de mercadoria, `input.amount` é o preço cheio: grava o valor com
 * o desconto de colaborador (ver `EMPLOYEE_PURCHASE_DISCOUNT_PERCENT`) e
 * deixa o preço cheio na descrição, pra conferência no histórico.
 */
export async function createEmployeeLedgerEntry(
  ctx: { tenantId: string; createdById: string },
  input: CreateEmployeeLedgerEntryInput,
  /** Selfie do próprio colaborador — só na tela Lançamentos (ver `createSelfServiceLedgerEntryAction`). */
  selfieUrl?: string
): Promise<CreateEmployeeLedgerResult> {
  const user = await prisma.user.findFirst({
    where: { id: input.userId, tenantId: ctx.tenantId },
    select: { id: true },
  });
  if (!user) return { ok: false, error: "Colaborador não encontrado." };

  const isPurchase = input.type === "PURCHASE";
  const amount = isPurchase ? employeePurchaseNetAmount(input.amount) : round2(input.amount);
  const discountNote = `preço cheio ${formatBRL(round2(input.amount))}, ${EMPLOYEE_PURCHASE_DISCOUNT_PERCENT}% de desconto de colaborador`;
  const description = isPurchase
    ? input.description
      ? `${input.description} (${discountNote})`
      : `${discountNote.charAt(0).toUpperCase()}${discountNote.slice(1)}`
    : input.description || null;

  const created = await prisma.employeeLedgerEntry.create({
    data: {
      tenantId: ctx.tenantId,
      userId: input.userId,
      type: input.type,
      amount,
      description,
      selfieUrl: selfieUrl ?? null,
      createdById: ctx.createdById,
    },
    select: { id: true },
  });

  return { ok: true, id: created.id, amount };
}

/**
 * Desconta do Pagamento por horas `paymentId` (que acabou de virar PAGO) o
 * Adiantamento/Mercadoria pendente do colaborador, do mais antigo pro mais
 * novo, até o valor do pagamento — é o mesmo "Líquido a receber" mostrado na
 * tela de Horas, agora aplicado de fato: o que foi descontado sai de
 * pendente e fica ligado ao pagamento (`deductedInEntryId`), pra voltar a
 * pendente se o pagamento for revertido/excluído (ver
 * `revertPaymentDeductions`). Quando o último lançamento não cabe
 * inteiro, ele é dividido: a parte descontada vira um lançamento PAGO à
 * parte e o restante continua pendente pra ser descontado depois.
 */
export async function applyPaymentDeductions(
  tx: Prisma.TransactionClient,
  /** `id` nulo: dívida acertada sem nenhum pagamento da loja junto. */
  payment: { id: string | null; tenantId: string; userId: string; amount: number },
  settledAt: Date
): Promise<number> {
  const pending = await tx.employeeLedgerEntry.findMany({
    where: {
      tenantId: payment.tenantId,
      userId: payment.userId,
      status: "PENDING",
      type: { in: ["ADVANCE", "PURCHASE"] },
    },
    orderBy: { createdAt: "asc" },
  });

  let budget = round2(payment.amount);
  let deducted = 0;
  for (const entry of pending) {
    if (budget <= 0) break;
    const amount = Number(entry.amount);
    if (amount <= budget) {
      await tx.employeeLedgerEntry.update({
        where: { id: entry.id },
        data: { status: "PAID", settledAt, deductedInEntryId: payment.id },
      });
      budget = round2(budget - amount);
      deducted = round2(deducted + amount);
      continue;
    }

    await tx.employeeLedgerEntry.update({
      where: { id: entry.id },
      data: { amount: round2(amount - budget) },
    });
    await tx.employeeLedgerEntry.create({
      data: {
        tenantId: entry.tenantId,
        userId: entry.userId,
        type: entry.type,
        amount: budget,
        description: `${entry.description ?? EMPLOYEE_LEDGER_TYPE_LABELS[entry.type]} (parte descontada)`,
        status: "PAID",
        settledAt,
        selfieUrl: entry.selfieUrl,
        paidSelfieUrl: entry.paidSelfieUrl,
        deductedInEntryId: payment.id,
        createdById: entry.createdById,
        createdAt: entry.createdAt,
      },
    });
    deducted = round2(deducted + budget);
    budget = 0;
  }
  return deducted;
}

/** Desfaz `applyPaymentDeductions`: o que o pagamento descontou volta a ficar pendente. */
async function revertPaymentDeductions(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string
) {
  return tx.employeeLedgerEntry.updateMany({
    where: { tenantId, deductedInEntryId: paymentId },
    data: { status: "PENDING", settledAt: null, deductedInEntryId: null },
  });
}

export const PART_OF_SETTLEMENT_ERROR =
  "Esse valor foi pago junto com outros. Abra Horas e comissão do colaborador e use Editar ou Reverter no pagamento.";

/**
 * Pagamento único (ver `settlement-service.ts`): tudo que foi pago junto tem o
 * mesmo `settledAt`. Mexer só num pedaço deixaria o desconto maior que o pago,
 * então ele só é desfeito inteiro. Pagamento de horas sozinho, com os próprios
 * descontos, continua podendo ser revertido por aqui.
 */
export async function isPartOfSettlement(tenantId: string, entryId: string): Promise<boolean> {
  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id: entryId, tenantId, status: "PAID", settledAt: { not: null } },
    select: { userId: true, type: true, settledAt: true },
  });
  if (!entry || entry.type === "ADVANCE" || entry.type === "PURCHASE") return false;
  const others = await prisma.employeeLedgerEntry.count({
    where: {
      tenantId,
      userId: entry.userId,
      settledAt: entry.settledAt,
      id: { not: entryId },
      // Horas pagas sozinhas devolvem os próprios descontos ao serem revertidas.
      ...(entry.type === "HOURLY_PAYMENT" ? { type: { in: ["HOURLY_PAYMENT", "OTHER", "COMMISSION_PAYMENT"] } } : {}),
    },
  });
  return others > 0;
}

export type SettleEmployeeLedgerResult =
  | { ok: true; id: string; deducted: number }
  | { ok: false; error: string };

/**
 * Marca um lançamento como PAGO — num Pagamento por horas, também desconta
 * na hora o Adiantamento/Mercadoria pendente (ver
 * `applyPaymentDeductions`). `updateMany` com `status: "PENDING"` no
 * filtro: dois cliques simultâneos não descontam duas vezes.
 */
async function markEmployeeLedgerEntryPaid(
  entry: { id: string; tenantId: string; userId: string; type: EmployeeLedgerTypeValue; amount: number },
  paidSelfieUrl?: string
): Promise<number> {
  const settledAt = new Date();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.employeeLedgerEntry.updateMany({
      where: { id: entry.id, tenantId: entry.tenantId, status: "PENDING" },
      data: { status: "PAID", settledAt, ...(paidSelfieUrl ? { paidSelfieUrl } : {}) },
    });
    if (updated.count === 0 || entry.type !== "HOURLY_PAYMENT") return 0;
    return applyPaymentDeductions(tx, entry, settledAt);
  });
}

export async function settleEmployeeLedgerEntry(
  tenantId: string,
  id: string
): Promise<SettleEmployeeLedgerResult> {
  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id, tenantId },
    select: { id: true, status: true, type: true, amount: true, userId: true },
  });
  if (!entry) return { ok: false, error: "Lançamento não encontrado." };
  if (entry.status === "PAID") return { ok: true, id: entry.id, deducted: 0 };

  const deducted = await markEmployeeLedgerEntryPaid({
    id: entry.id,
    tenantId,
    userId: entry.userId,
    type: entry.type,
    amount: Number(entry.amount),
  });

  return { ok: true, id: entry.id, deducted };
}

/**
 * Reverte um lançamento marcado como pago de volta pra pendente — corrige um
 * "Marcar como pago" (ou confirmação por selfie) feito por engano. Mantém
 * `paidSelfieUrl` como prova de que o colaborador confirmou ter levado a
 * mercadoria/adiantamento; só limpa `status`/`settledAt`, que é o que faz o
 * valor voltar a contar como pendente.
 */
export async function revertEmployeeLedgerEntryToPending(
  tenantId: string,
  id: string
): Promise<EmployeeLedgerResult> {
  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id, tenantId },
    select: { id: true, status: true, type: true },
  });
  if (!entry) return { ok: false, error: "Lançamento não encontrado." };
  if (entry.status === "PENDING") return { ok: true, id: entry.id };
  if (await isPartOfSettlement(tenantId, id)) return { ok: false, error: PART_OF_SETTLEMENT_ERROR };
  // Pagamento de comissão não tem "pendente": as vendas continuariam marcadas
  // como pagas. Pra desfazer, exclui o lançamento (libera as vendas de novo).
  if (entry.type === "COMMISSION_PAYMENT") {
    return { ok: false, error: "Pagamento de comissão não volta pra pendente — exclua o lançamento pra desfazer." };
  }

  // Pagamento por horas revertido: o que ele tinha descontado volta junto pra
  // pendente, senão a dívida sumia sem o dinheiro ter sido descontado.
  await prisma.$transaction(async (tx) => {
    await tx.employeeLedgerEntry.update({
      where: { id },
      data: { status: "PENDING", settledAt: null, deductedInEntryId: null },
    });
    if (entry.type === "HOURLY_PAYMENT") await revertPaymentDeductions(tx, tenantId, id);
  });

  return { ok: true, id: entry.id };
}

export type RevertDebtEntriesResult =
  | { ok: true; count: number; total: number }
  | { ok: false; error: string };

/**
 * Reverte de uma vez todos os Adiantamento/Mercadoria de um colaborador que
 * estão marcados como pagos — limpeza dos lançamentos fechados por engano
 * pela confirmação por selfie no Ponto (bug travado em
 * `confirmEmployeeLedgerEntryBySelfie`), que sozinha faz a dívida do
 * colaborador com a loja sumir do desconto. Mesma regra do botão por linha
 * (`revertEmployeeLedgerEntryToPending`), só que em lote: mantém
 * `paidSelfieUrl` como prova de que ele confirmou ter levado o
 * item/adiantamento, e devolve o valor pra contar como desconto no
 * Pagamento por horas. Nunca toca em HOURLY_PAYMENT nem OTHER, que são o que
 * a loja deve a ele — esses continuam pagos.
 */
export async function revertPaidDebtEntriesToPending(
  tenantId: string,
  userId: string
): Promise<RevertDebtEntriesResult> {
  const entries = await prisma.employeeLedgerEntry.findMany({
    where: { tenantId, userId, status: "PAID", type: { in: ["ADVANCE", "PURCHASE"] } },
    select: { id: true, amount: true },
  });
  if (entries.length === 0) {
    return {
      ok: false,
      error: "Nenhum adiantamento ou mercadoria marcado como pago pra reverter neste colaborador.",
    };
  }

  await prisma.employeeLedgerEntry.updateMany({
    where: { tenantId, id: { in: entries.map((entry) => entry.id) } },
    data: { status: "PENDING", settledAt: null, deductedInEntryId: null },
  });

  const total = round2(entries.reduce((sum, entry) => sum + Number(entry.amount), 0));
  return { ok: true, count: entries.length, total };
}

export type DeleteEmployeeLedgerEntryResult =
  | { ok: true; userName: string; type: string; amount: number }
  | { ok: false; error: string };

/**
 * Exclui um lançamento lançado errado — diferente de `settleEmployeeLedgerEntry`
 * (que só muda o status), remove o registro por completo. Sem restrição por
 * status: um lançamento marcado como pago por engano também precisa poder
 * ser apagado.
 */
export async function deleteEmployeeLedgerEntry(
  tenantId: string,
  id: string
): Promise<DeleteEmployeeLedgerEntryResult> {
  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id, tenantId },
    select: { id: true, type: true, amount: true, user: { select: { name: true } } },
  });
  if (!entry) return { ok: false, error: "Lançamento não encontrado." };
  if (await isPartOfSettlement(tenantId, id)) return { ok: false, error: PART_OF_SETTLEMENT_ERROR };

  await prisma.$transaction(async (tx) => {
    if (entry.type === "HOURLY_PAYMENT") await revertPaymentDeductions(tx, tenantId, entry.id);
    await tx.employeeLedgerEntry.delete({ where: { id: entry.id } });
  });

  return { ok: true, userName: entry.user.name, type: entry.type, amount: Number(entry.amount) };
}

export type EmployeeLedgerSummaryRow = {
  userId: string;
  userName: string;
  advancePending: number;
  purchasePending: number;
  hourlyPending: number;
  otherPending: number;
  totalPending: number;
};

/** Saldo pendente por colaborador — só quem tem pelo menos um lançamento pendente. */
export async function getEmployeeLedgerSummary(tenantId: string): Promise<EmployeeLedgerSummaryRow[]> {
  const pending = await prisma.employeeLedgerEntry.findMany({
    where: { tenantId, status: "PENDING", user: { mergedIntoId: null } },
    select: { userId: true, type: true, amount: true, user: { select: { name: true } } },
  });

  const byUser = new Map<string, EmployeeLedgerSummaryRow>();
  for (const entry of pending) {
    const current = byUser.get(entry.userId) ?? {
      userId: entry.userId,
      userName: entry.user.name,
      advancePending: 0,
      purchasePending: 0,
      hourlyPending: 0,
      otherPending: 0,
      totalPending: 0,
    };
    const amount = Number(entry.amount);
    if (entry.type === "ADVANCE") current.advancePending = round2(current.advancePending + amount);
    else if (entry.type === "PURCHASE") current.purchasePending = round2(current.purchasePending + amount);
    else if (entry.type === "HOURLY_PAYMENT") current.hourlyPending = round2(current.hourlyPending + amount);
    else current.otherPending = round2(current.otherPending + amount);
    current.totalPending = round2(
      current.advancePending + current.purchasePending + current.hourlyPending + current.otherPending
    );
    byUser.set(entry.userId, current);
  }

  return [...byUser.values()].sort((a, b) => b.totalPending - a.totalPending);
}

/**
 * Adiantamento + Mercadoria pendentes de um único colaborador — o que ele
 * deve à loja, usado como desconto informativo na tela de Pagamento por
 * horas (ver `HorasPanel`). Não inclui Pagamento por hora nem Outro, que não
 * são dívida do colaborador com a loja.
 */
export async function getEmployeeDeductionsPending(
  tenantId: string,
  userId: string
): Promise<{ advancePending: number; purchasePending: number }> {
  const pending = await prisma.employeeLedgerEntry.findMany({
    where: { tenantId, userId, status: "PENDING", type: { in: ["ADVANCE", "PURCHASE"] } },
    select: { type: true, amount: true },
  });

  let advancePending = 0;
  let purchasePending = 0;
  for (const entry of pending) {
    const amount = Number(entry.amount);
    if (entry.type === "ADVANCE") advancePending = round2(advancePending + amount);
    else purchasePending = round2(purchasePending + amount);
  }
  return { advancePending, purchasePending };
}

export type PendingLedgerEntry = {
  id: string;
  type: EmployeeLedgerTypeValue;
  amount: number;
  description: string | null;
  createdAt: Date;
  /** Num Pagamento por horas, quanto de adiantamento/mercadoria pendente vai ser descontado se ele for confirmado agora. */
  deductionPreview: number;
};

/**
 * Lançamentos pendentes de um colaborador que a loja deve a ele — usado na
 * confirmação por selfie no Ponto ("confirmar recebimento"). Não inclui
 * ADVANCE/PURCHASE: esses são dívida do colaborador COM a loja (adiantamento
 * recebido, mercadoria levada), então "confirmar recebimento" não se aplica
 * — quitar essa dívida é feito pelo desconto na hora de pagar as horas (ver
 * `getEmployeeDeductionsPending`) ou manualmente pelo Admin/Gerente na
 * tabela de Lançamentos, nunca pelo próprio colaborador com uma selfie.
 */
export async function listPendingLedgerEntriesForEmployee(
  tenantId: string,
  userId: string
): Promise<PendingLedgerEntry[]> {
  const entries = await prisma.employeeLedgerEntry.findMany({
    where: { tenantId, userId, status: "PENDING", type: { in: ["HOURLY_PAYMENT", "OTHER"] } },
    select: { id: true, type: true, amount: true, description: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const { advancePending, purchasePending } = await getEmployeeDeductionsPending(tenantId, userId);
  const debt = round2(advancePending + purchasePending);
  // Cada pagamento é confirmado sozinho: a prévia de cada um considera a
  // dívida inteira (a tela recarrega a lista depois de cada confirmação).
  return entries.map((entry) => {
    const amount = Number(entry.amount);
    return {
      ...entry,
      amount,
      deductionPreview: entry.type === "HOURLY_PAYMENT" ? Math.min(amount, debt) : 0,
    };
  });
}

export type EmployeeOwingPurchases = {
  userId: string;
  name: string;
  total: number;
  count: number;
  oldestAt: Date;
};

/**
 * Colaboradores com Compra de mercadoria ainda pendente — aviso do
 * Dashboard. Some quando a mercadoria é descontada num pagamento (vira
 * PAGO); o lançamento continua no histórico de Colaboradores.
 */
export async function listEmployeesOwingPurchases(tenantId: string): Promise<EmployeeOwingPurchases[]> {
  const groups = await prisma.employeeLedgerEntry.groupBy({
    by: ["userId"],
    where: { tenantId, status: "PENDING", type: "PURCHASE", user: { mergedIntoId: null } },
    _sum: { amount: true },
    _count: true,
    _min: { createdAt: true },
  });
  if (groups.length === 0) return [];

  const users = await prisma.user.findMany({
    where: { tenantId, id: { in: groups.map((group) => group.userId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(users.map((user) => [user.id, user.name]));

  return groups
    .map((group) => ({
      userId: group.userId,
      name: nameById.get(group.userId) ?? "Colaborador",
      total: round2(Number(group._sum.amount ?? 0)),
      count: group._count,
      oldestAt: group._min.createdAt ?? new Date(),
    }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Confirmação do próprio colaborador de que recebeu o pagamento, com selfie
 * como "assinatura" — só quita um lançamento que pertence a ele mesmo,
 * diferente de `settleEmployeeLedgerEntry` (ação administrativa, sem foto).
 * Nunca aceita ADVANCE/PURCHASE aqui, mesma trava de
 * `listPendingLedgerEntriesForEmployee` — sem isso o colaborador "confirmava
 * recebimento" de uma mercadoria/adiantamento que só tinha levado da loja, e
 * o lançamento virava PAID como se a dívida já tivesse sido quitada.
 */
export async function confirmEmployeeLedgerEntryBySelfie(
  tenantId: string,
  userId: string,
  entryId: string,
  selfieUrl: string
): Promise<SettleEmployeeLedgerResult> {
  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id: entryId, tenantId, userId },
    select: { id: true, status: true, type: true, amount: true },
  });
  if (!entry) return { ok: false, error: "Lançamento não encontrado." };
  if (entry.type === "ADVANCE" || entry.type === "PURCHASE") {
    return {
      ok: false,
      error: "Adiantamento e mercadoria são dívida com a loja — não dá pra confirmar como recebido.",
    };
  }
  if (entry.status === "PAID") return { ok: true, id: entry.id, deducted: 0 };

  const deducted = await markEmployeeLedgerEntryPaid(
    { id: entry.id, tenantId, userId, type: entry.type, amount: Number(entry.amount) },
    selfieUrl
  );

  return { ok: true, id: entry.id, deducted };
}
