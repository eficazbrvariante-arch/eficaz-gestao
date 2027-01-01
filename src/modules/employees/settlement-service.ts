import { prisma } from "@/lib/prisma";
import type { EmployeeLedgerType } from "@/generated/prisma/enums";
import { longTransaction } from "@/lib/long-transaction";
import { formatISODate } from "@/lib/format";
import { computeSettlementTotals } from "@/lib/settlement-totals";
import {
  COMMISSION_ALREADY_PAID,
  createCommissionPayment,
  isCommissionAlreadyPaidError,
  prepareCommissionPayment,
} from "./commission-payment-service";
import { applyPaymentDeductions } from "./employee-ledger-service";
import { computeHourlyPaymentPreview, prepareHourlyPayment } from "./hourly-payment-service";

/**
 * Pagamento único do colaborador (pedido do dono): horas + comissão + o que já
 * estava pendente, menos adiantamento e mercadoria, tudo quitado junto — ou
 * grava tudo, ou nada.
 *
 * Cada parte continua sendo um `EmployeeLedgerEntry` normal. O que marca que
 * foram pagas juntas é o mesmo `settledAt`, que também vale para os pagamentos
 * de horas antigos (eles já gravavam os descontos com o mesmo horário).
 */

const DEBT_TYPES: EmployeeLedgerType[] = ["ADVANCE", "PURCHASE"];
const MISMATCH = "Os valores mudaram desde que a tela foi aberta. Confira o novo total e pague de novo.";

const isDebt = (type: EmployeeLedgerType) => DEBT_TYPES.includes(type);
const round2 = (value: number) => Math.round(value * 100) / 100;
const sum = (rows: { amount: unknown }[]) => round2(rows.reduce((total, row) => total + Number(row.amount), 0));

class SettlementError extends Error {}

export type SettlementInput = {
  userId: string;
  from: string;
  to: string;
  includeHours: boolean;
  includeCommission: boolean;
  includeDeductions: boolean;
  transportAmount: number;
  /** A dívida passou do pagamento e o colaborador pagou a diferença: quita tudo. */
  settleRemainder: boolean;
  /** Total que estava na tela (negativo = colaborador paga a loja). Diferente do recalculado, não paga. */
  expectedNet: number;
};

export type SettlementResult = { ok: true; net: number; credits: number; deducted: number } | { ok: false; error: string };

export async function registerSettlement(
  ctx: { tenantId: string; createdById: string },
  input: SettlementInput
): Promise<SettlementResult> {
  const { tenantId } = ctx;
  const employee = await prisma.user.findFirst({
    where: { id: input.userId, tenantId },
    select: { mergedIntoId: true },
  });
  if (!employee) return { ok: false, error: "Colaborador não encontrado." };
  if (employee.mergedIntoId) return { ok: false, error: "Este cadastro foi unificado — pague pelo cadastro novo." };

  const transport = round2(Math.max(0, input.transportAmount));
  const period = { userId: input.userId, from: input.from, to: input.to };

  // Horas zeradas (ou período já pago) não impedem pagar só a comissão.
  const hoursPreview = input.includeHours
    ? await computeHourlyPaymentPreview(tenantId, input.userId, { from: input.from, to: input.to })
    : null;
  const hasHours = Boolean(
    hoursPreview && (hoursPreview.totalMinutes > 0 || hoursPreview.hasIncompleteDays || hoursPreview.hasOpenToday)
  );
  const hours = hasHours ? await prepareHourlyPayment(ctx, { ...period, transportAmount: transport }) : null;
  if (hours && !hours.ok) return hours;

  const commission = input.includeCommission ? await prepareCommissionPayment(tenantId, period) : null;
  const paidAt = new Date();

  try {
    return await longTransaction(async (tx): Promise<SettlementResult> => {
      // Trava o colaborador: dois cliques (ou duas telas) não pagam duas vezes.
      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${input.userId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const pending = await tx.employeeLedgerEntry.findMany({
        where: { tenantId, userId: input.userId, status: "PENDING" },
        select: { id: true, type: true, amount: true },
      });
      if (hours) {
        const last = await tx.employeeLedgerEntry.aggregate({
          where: { tenantId, userId: input.userId, type: "HOURLY_PAYMENT", hourlyPeriodTo: { not: null } },
          _max: { hourlyPeriodTo: true },
        });
        if ((last._max.hourlyPeriodTo?.toISOString().slice(0, 10) ?? null) !== hours.coveredThrough) {
          throw new SettlementError(MISMATCH);
        }
      }

      const previous = pending.filter((entry) => !isDebt(entry.type));
      const totals = computeSettlementTotals({
        hours: hours ? round2(hours.amount - transport) : 0,
        commission: commission?.ok ? commission.amount : 0,
        transport,
        previousCredits: sum(previous),
        debts: sum(pending.filter((entry) => isDebt(entry.type))),
        includeDeductions: input.includeDeductions,
        settleRemainder: input.settleRemainder,
      });
      if (totals.credits <= 0 && totals.deducted <= 0) {
        throw new SettlementError("Não há nada a pagar com o que está marcado.");
      }
      if (Math.abs(totals.net - input.expectedNet) >= 0.005) throw new SettlementError(MISMATCH);

      const paidIds: string[] = [];
      const hourlyData = hours
        ? hours.data
        : transport > 0
          ? {
              tenantId,
              userId: input.userId,
              type: "HOURLY_PAYMENT" as const,
              amount: transport,
              description: `Passagem ${transport.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
              createdById: ctx.createdById,
            }
          : null;
      if (hourlyData) {
        const entry = await tx.employeeLedgerEntry.create({
          data: { ...hourlyData, status: "PAID", settledAt: paidAt, createdAt: paidAt },
          select: { id: true },
        });
        paidIds.push(entry.id);
      }
      if (commission?.ok) paidIds.push(await createCommissionPayment(tx, ctx, period, commission, paidAt));
      if (previous.length > 0) {
        const updated = await tx.employeeLedgerEntry.updateMany({
          where: { id: { in: previous.map((entry) => entry.id) }, tenantId, status: "PENDING" },
          data: { status: "PAID", settledAt: paidAt },
        });
        if (updated.count !== previous.length) throw new SettlementError(MISMATCH);
        paidIds.push(...previous.map((entry) => entry.id));
      }
      if (totals.deducted > 0) {
        const deducted = await applyPaymentDeductions(
          tx,
          { id: paidIds[0] ?? null, tenantId, userId: input.userId, amount: totals.deducted },
          paidAt
        );
        if (deducted !== totals.deducted) throw new SettlementError(MISMATCH);
      }
      return { ok: true, net: totals.net, credits: totals.credits, deducted: totals.deducted };
    });
  } catch (error) {
    if (error instanceof SettlementError) return { ok: false, error: error.message };
    if (isCommissionAlreadyPaidError(error)) return { ok: false, error: COMMISSION_ALREADY_PAID };
    throw error;
  }
}

export type SettlementItem = {
  id: string;
  type: EmployeeLedgerType;
  amount: number;
  description: string | null;
  isDebt: boolean;
};

export type SettlementHistoryRow = {
  /** `settledAt` em ISO — identifica o pagamento dentro do colaborador. */
  key: string;
  paidAt: Date;
  items: SettlementItem[];
  credits: number;
  debts: number;
  net: number;
  hasCommission: boolean;
};

/** Pagamentos já feitos, mais recente primeiro, com tudo que foi quitado junto. */
export async function listSettlements(tenantId: string, userId: string, take = 20): Promise<SettlementHistoryRow[]> {
  const groups = await prisma.employeeLedgerEntry.groupBy({
    by: ["settledAt"],
    where: { tenantId, userId, status: "PAID", settledAt: { not: null } },
    orderBy: { settledAt: "desc" },
    take,
  });
  const dates = groups.flatMap((group) => (group.settledAt ? [group.settledAt] : []));
  const entries = await prisma.employeeLedgerEntry.findMany({
    where: { tenantId, userId, status: "PAID", settledAt: { in: dates } },
    select: { id: true, type: true, amount: true, description: true, settledAt: true },
    orderBy: [{ type: "asc" }, { createdAt: "asc" }],
  });

  return dates.map((paidAt) => {
    const items = entries
      .filter((entry) => entry.settledAt?.getTime() === paidAt.getTime())
      .map(({ id, type, amount, description }) => ({ id, type, amount: Number(amount), description, isDebt: isDebt(type) }))
      .sort((a, b) => Number(a.isDebt) - Number(b.isDebt));
    const credits = sum(items.filter((item) => !item.isDebt));
    const debts = sum(items.filter((item) => item.isDebt));
    return {
      key: paidAt.toISOString(),
      paidAt,
      items,
      credits,
      debts,
      net: round2(credits - debts),
      hasCommission: items.some((item) => item.type === "COMMISSION_PAYMENT"),
    };
  });
}

export type RevertSettlementResult =
  | {
      ok: true;
      net: number;
      /** O que estava no pagamento, para "Editar" reabrir o painel igual. */
      reopen: { from: string | null; to: string | null; transport: number; hours: boolean; commission: boolean; deductions: boolean };
    }
  | { ok: false; error: string };

/**
 * Desfaz um pagamento inteiro: as horas e as vendas voltam para "a pagar", e o
 * que foi descontado volta a ficar pendente. Lançamento que já existia antes
 * do pagamento volta a pendente em vez de ser apagado.
 *
 * `reopenHours` ("Editar"): apaga também as horas lançadas antes, pra serem
 * calculadas de novo no painel.
 */
export async function revertSettlement(
  tenantId: string,
  userId: string,
  key: string,
  options: { canRevertCommission: boolean; reopenHours?: boolean }
): Promise<RevertSettlementResult> {
  const settledAt = new Date(key);
  if (Number.isNaN(settledAt.getTime())) return { ok: false, error: "Pagamento não encontrado." };

  try {
    return await longTransaction(async (tx): Promise<RevertSettlementResult> => {
      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${userId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const entries = await tx.employeeLedgerEntry.findMany({
        where: { tenantId, userId, status: "PAID", settledAt },
      });
      if (entries.length === 0) throw new SettlementError("Esse pagamento já foi revertido. Atualize a página.");

      const commissions = entries.filter((entry) => entry.type === "COMMISSION_PAYMENT");
      if (commissions.length > 0 && !options.canRevertCommission) {
        throw new SettlementError("Só o Administrador pode reverter um pagamento com comissão.");
      }

      const hourly = entries.filter((entry) => entry.type === "HOURLY_PAYMENT");
      const toDelete = hourly.filter(
        (entry) => options.reopenHours || entry.createdAt.getTime() === settledAt.getTime()
      );
      const lastDay = toDelete.reduce<Date | null>(
        (max, entry) => (entry.hourlyPeriodTo && (!max || entry.hourlyPeriodTo > max) ? entry.hourlyPeriodTo : max),
        null
      );
      if (lastDay) {
        // A contagem recomeça depois do último período lançado: apagar um do
        // meio deixaria horas que nunca mais seriam pagas.
        const later = await tx.employeeLedgerEntry.findFirst({
          where: {
            tenantId,
            userId,
            type: "HOURLY_PAYMENT",
            hourlyPeriodTo: { gt: lastDay },
            id: { notIn: toDelete.map((entry) => entry.id) },
          },
          select: { hourlyPeriodFrom: true, hourlyPeriodTo: true },
          orderBy: { hourlyPeriodTo: "desc" },
        });
        if (later) {
          const label = [later.hourlyPeriodFrom, later.hourlyPeriodTo]
            .flatMap((date) => (date ? [formatISODate(date.toISOString().slice(0, 10))] : []))
            .join(" a ");
          throw new SettlementError(`Já existe um pagamento de horas mais novo (${label}). Reverta ele primeiro.`);
        }
      }

      const deleteIds = [...toDelete, ...commissions].map((entry) => entry.id);
      // Volta a pendente antes de apagar: apagar o pagamento solta o vínculo do desconto.
      await tx.employeeLedgerEntry.updateMany({
        where: { tenantId, id: { in: entries.map((entry) => entry.id).filter((id) => !deleteIds.includes(id)) } },
        data: { status: "PENDING", settledAt: null, deductedInEntryId: null },
      });
      await tx.employeeLedgerEntry.deleteMany({ where: { tenantId, id: { in: deleteIds } } });

      const days = [
        ...toDelete.flatMap((entry) => [entry.hourlyPeriodFrom, entry.hourlyPeriodTo]),
        ...commissions.flatMap((entry) => [entry.commissionPeriodFrom, entry.commissionPeriodTo]),
      ]
        .flatMap((date) => (date ? [date.toISOString().slice(0, 10)] : []))
        .sort();
      const debts = entries.filter((entry) => isDebt(entry.type));
      return {
        ok: true,
        net: round2(sum(entries.filter((entry) => !isDebt(entry.type))) - sum(debts)),
        reopen: {
          from: days[0] ?? null,
          to: days.at(-1) ?? null,
          transport: round2(toDelete.reduce((total, entry) => total + transportFromDescription(entry.description), 0)),
          hours: toDelete.some((entry) => entry.hourlyPeriodTo !== null),
          commission: commissions.length > 0,
          deductions: debts.length > 0,
        },
      };
    });
  } catch (error) {
    if (error instanceof SettlementError) return { ok: false, error: error.message };
    throw error;
  }
}

/** A passagem fica só na descrição das horas ("… + Passagem 12,00"). */
export function transportFromDescription(description: string | null): number {
  const match = /(?:^|\+ )Passagem ([\d.]+,\d{2})$/.exec(description ?? "");
  return match ? Number(match[1].replaceAll(".", "").replace(",", ".")) : 0;
}
