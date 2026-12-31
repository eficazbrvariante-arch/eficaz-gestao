import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { PaymentMethod, UserRole } from "@/generated/prisma/enums";
import { PERIOD_LIST_LIMIT } from "@/lib/custom-period";
import { formatBRL } from "@/lib/format";
import { canAccessDisplayCash } from "@/lib/permissions";
import type { DisplayCashEntryInput } from "@/lib/validations/display-cash";

/**
 * Caixa dos Expositores: tudo o que é recebido dos expositores, separado do caixa
 * da loja (pedido do dono, 28/12/2026). Não abre nem fecha: o dinheiro na mão é a
 * soma das entradas menos as saídas em espécie; Pix e cartão aparecem à parte. Lançamento não se apaga — corrige com outro.
 */

const LIST_LIMIT = 200;

type Actor = { id: string; name: string; tenantId: string };

/** Administrador sempre; Gerente só se o Admin liberou em `/usuarios`. Lido do banco a cada acesso. */
export async function hasDisplayCashAccess(user: { id: string; role: UserRole }) {
  if (user.role !== "MANAGER") return canAccessDisplayCash(user.role, false);
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { canAccessDisplayCash: true } });
  return canAccessDisplayCash(user.role, row?.canAccessDisplayCash ?? false);
}

/** Valor recebido de um expositor, em qualquer forma. Roda na mesma transação do recebimento. */
export async function recordDisplayCashReceipt(
  tx: Prisma.TransactionClient,
  actor: Actor,
  input: { amount: number; paymentMethod: PaymentMethod; description: string; settlementId: string | null }
) {
  await tx.displayCashEntry.create({
    data: { tenantId: actor.tenantId, type: "IN", userId: actor.id, userName: actor.name, ...input },
  });
}

async function sumByType(db: Prisma.TransactionClient, where: Prisma.DisplayCashEntryWhereInput) {
  const rows = await db.displayCashEntry.groupBy({ by: ["type"], where, _sum: { amount: true } });
  const sum = (type: "IN" | "OUT") => Number(rows.find((row) => row.type === type)?._sum.amount ?? 0);
  return { in: sum("IN"), out: sum("OUT") };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Trava o caixa até o fim da transação e confere se tem o dinheiro: duas saídas
 * ao mesmo tempo não tiram mais do que tem. Devolve o motivo, se não der.
 */
async function lockCashFor(tx: Prisma.TransactionClient, tenantId: string, amount: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`display-cash:${tenantId}`}))`;
  const totals = await sumByType(tx, { tenantId, paymentMethod: "CASH" });
  const balance = round2(totals.in - totals.out);
  return amount > balance ? `O valor passa do que tem no caixa (${formatBRL(balance)}).` : null;
}

/** Comissão paga ao expositor. Roda na mesma transação do pagamento; devolve o erro, se não der. */
export async function recordDisplayCashPayout(
  tx: Prisma.TransactionClient,
  actor: Actor,
  input: { amount: number; paymentMethod: PaymentMethod; description: string }
) {
  const error = input.paymentMethod === "CASH" ? await lockCashFor(tx, actor.tenantId, input.amount) : null;
  if (error) return error;
  await tx.displayCashEntry.create({
    data: { tenantId: actor.tenantId, type: "OUT", userId: actor.id, userName: actor.name, ...input },
  });
  return null;
}

export async function createDisplayCashEntry(
  actor: Actor,
  input: DisplayCashEntryInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  return prisma.$transaction(async (tx) => {
    const error = input.type === "OUT" ? await lockCashFor(tx, actor.tenantId, input.amount) : null;
    if (error) return { ok: false, error };
    await tx.displayCashEntry.create({
      data: { tenantId: actor.tenantId, userId: actor.id, userName: actor.name, ...input },
    });
    return { ok: true };
  });
}

/** `period` muda os totais; com `onlyPeriod`, o histórico também mostra só ele. O saldo é sempre o de agora. */
export async function getDisplayCashOverview(
  tenantId: string,
  period: { start: Date; end: Date },
  { onlyPeriod = false }: { onlyPeriod?: boolean } = {}
) {
  const thisMonth = { tenantId, createdAt: { gte: period.start, lt: period.end } };
  const [all, monthTotals, monthOther, entries] = await Promise.all([
    sumByType(prisma, { tenantId, paymentMethod: "CASH" }),
    sumByType(prisma, { ...thisMonth, paymentMethod: "CASH" }),
    sumByType(prisma, { ...thisMonth, paymentMethod: { not: "CASH" } }),
    prisma.displayCashEntry.findMany({
      where: onlyPeriod ? thisMonth : { tenantId },
      orderBy: { createdAt: "desc" },
      take: onlyPeriod ? PERIOD_LIST_LIMIT : LIST_LIMIT,
      select: { id: true, type: true, amount: true, paymentMethod: true, description: true, userName: true, createdAt: true },
    }),
  ]);
  return {
    balance: round2(all.in - all.out),
    monthIn: monthTotals.in,
    monthOut: monthTotals.out,
    monthOther: monthOther.in,
    entries: entries.map((entry) => ({ ...entry, amount: Number(entry.amount) })),
  };
}
