import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { formatISODate, todayISO } from "@/lib/format";
import { listEffectiveEntries, type EffectiveAttendanceEntry } from "@/modules/attendance/attendance-service";
import { computeUncoveredHours } from "./employee-merge-rules";
import { getHourlyPaymentCoveredThrough, sumWorkedMinutesByDay } from "./hourly-payment-service";

const SELLER_ROLES = ["SELLER", "MANAGER"];

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export type EmployeeMergeInput = {
  sourceUserIds: string[];
  targetUserId: string;
  /** Vendas não têm como ser copiadas (contariam duas vezes no faturamento): ou passam para o destino, ou ficam nos cadastros antigos. */
  moveSales: boolean;
};

export type EmployeeMergeCounts = {
  attendanceEntries: number;
  workedMinutes: number;
  ledgerEntries: number;
  commissionPayments: number;
  sales: number;
  salesTotal: number;
};

export type EmployeeMergePreview = {
  sources: ({ userId: string; name: string; coveredThrough: string | null } & EmployeeMergeCounts)[];
  target: { userId: string; name: string; hourlyRate: number };
  /** Horas de todos os cadastros juntas, com sobreposição contada uma vez só. */
  mergedWorkedMinutes: number;
  uncoveredMinutes: number;
  uncoveredAmount: number;
  uncoveredFrom: string | null;
  uncoveredTo: string | null;
  /** Meses (`MM/AAAA`) em que mais de um cadastro vendeu: somar pode mudar a faixa de comissão. */
  commissionMonthsAffected: string[];
  blockers: string[];
  warnings: string[];
};

async function loadUsers(tenantId: string, ids: string[]) {
  return prisma.user.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, name: true, role: true, active: true, hourlyRate: true, mergedIntoId: true },
  });
}

/** Marcações efetivas de todo o histórico do colaborador. */
function listAllEffectiveEntries(tenantId: string, userId: string) {
  return listEffectiveEntries(tenantId, { userId, from: new Date(0), to: new Date(Date.now() + 86_400_000) });
}

function totalWorkedMinutes(entries: EffectiveAttendanceEntry[], now: Date) {
  return sumWorkedMinutesByDay(entries, now).reduce((sum, day) => sum + day.workedMinutes, 0);
}

async function countUserRecords(tenantId: string, userId: string) {
  const [attendanceEntries, ledgerEntries, commissionPayments, sales] = await Promise.all([
    prisma.attendanceEntry.count({ where: { tenantId, userId } }),
    prisma.employeeLedgerEntry.count({ where: { tenantId, userId } }),
    prisma.employeeLedgerEntry.count({ where: { tenantId, userId, type: "COMMISSION_PAYMENT" } }),
    prisma.sale.aggregate({ where: { tenantId, sellerId: userId }, _count: true, _sum: { total: true } }),
  ]);
  return {
    attendanceEntries,
    ledgerEntries,
    commissionPayments,
    sales: sales._count,
    salesTotal: Number(sales._sum.total ?? 0),
  };
}

/**
 * Conferência da unificação, sem alterar nada: quanto há em cada cadastro
 * antigo, o que o destino vai receber e o que impede de seguir. É recalculada
 * dentro de `mergeEmployees`, nunca confia no que a tela mostrou antes.
 */
export async function previewEmployeeMerge(
  tenantId: string,
  input: Omit<EmployeeMergeInput, "moveSales">
): Promise<EmployeeMergePreview | { error: string }> {
  const sourceIds = [...new Set(input.sourceUserIds)];
  if (sourceIds.length < 2) return { error: "Escolha os dois cadastros antigos." };
  if (sourceIds.includes(input.targetUserId)) {
    return { error: "O cadastro novo não pode ser um dos cadastros antigos." };
  }

  const users = await loadUsers(tenantId, [...sourceIds, input.targetUserId]);
  const target = users.find((user) => user.id === input.targetUserId);
  const sourceUsers = sourceIds.map((id) => users.find((user) => user.id === id));
  if (!target || sourceUsers.some((user) => !user)) return { error: "Colaborador não encontrado." };

  const now = new Date();
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!target.active) blockers.push(`${target.name} está arquivado(a) — o cadastro novo precisa estar ativo.`);
  if (target.mergedIntoId) blockers.push(`${target.name} já foi unificado(a) em outro cadastro.`);
  if (!SELLER_ROLES.includes(target.role)) blockers.push(`${target.name} precisa ser Vendedor ou Gerente.`);

  const targetCounts = await countUserRecords(tenantId, target.id);
  if (targetCounts.attendanceEntries + targetCounts.ledgerEntries + targetCounts.sales > 0) {
    blockers.push(
      `${target.name} já tem dados (${targetCounts.attendanceEntries} marcação(ões), ${targetCounts.ledgerEntries} lançamento(s), ${targetCounts.sales} venda(s)). Use um cadastro novo, sem nenhum dado.`
    );
  }

  const sources: EmployeeMergePreview["sources"] = [];
  const entriesBySource: EffectiveAttendanceEntry[][] = [];
  const coverage: (string | null)[] = [];
  for (const user of sourceUsers) {
    const source = user!;
    if (source.mergedIntoId) blockers.push(`Um dos cadastros de ${source.name} já foi unificado antes.`);
    if (!SELLER_ROLES.includes(source.role)) blockers.push(`${source.name} precisa ser Vendedor ou Gerente.`);

    const [counts, entries, coveredThrough] = await Promise.all([
      countUserRecords(tenantId, source.id),
      listAllEffectiveEntries(tenantId, source.id),
      getHourlyPaymentCoveredThrough(tenantId, source.id),
    ]);
    entriesBySource.push(entries);
    coverage.push(coveredThrough);
    sources.push({
      userId: source.id,
      name: source.name,
      coveredThrough,
      ...counts,
      workedMinutes: totalWorkedMinutes(entries, now),
    });
  }

  const snapshots = await prisma.commissionMonthlySnapshot.count({
    where: { tenantId, userId: { in: sourceIds } },
  });
  if (snapshots > 0) {
    blockers.push("Há mês de comissão com fechamento aprovado nesses cadastros — resolva esse fechamento antes de unificar.");
  }

  const hourlyRate = Number(target.hourlyRate);
  const uncovered = computeUncoveredHours(
    entriesBySource.map((entries, index) => ({ entries, coveredThrough: coverage[index] })),
    now
  );
  if (uncovered.incompleteDays.length > 0) {
    blockers.push(
      `Falta bater a saída em dia ainda não pago: ${uncovered.incompleteDays.map(formatISODate).join(", ")}. Corrija no Ponto do cadastro antigo antes de unificar.`
    );
  }
  if (uncovered.totalMinutes > 0 && hourlyRate <= 0) {
    blockers.push(`Configure o valor por hora de ${target.name} antes de unificar: há horas não pagas para lançar.`);
  }

  const distinctRates = new Set(sourceUsers.map((user) => Number(user!.hourlyRate)));
  distinctRates.add(hourlyRate);
  if (distinctRates.size > 1) {
    warnings.push(
      `Os valores por hora são diferentes. A partir da unificação vale o de ${target.name}, inclusive para as horas ainda não pagas.`
    );
  }

  const sales = await prisma.sale.findMany({
    where: { tenantId, sellerId: { in: sourceIds }, status: "COMPLETED" },
    select: { sellerId: true, createdAt: true },
  });
  const sellersByMonth = new Map<string, Set<string>>();
  for (const sale of sales) {
    const month = todayISO(sale.createdAt).slice(0, 7);
    sellersByMonth.set(month, (sellersByMonth.get(month) ?? new Set()).add(sale.sellerId));
  }
  const commissionMonthsAffected = [...sellersByMonth.entries()]
    .filter(([, sellers]) => sellers.size > 1)
    .map(([month]) => month)
    .sort()
    .map((month) => `${month.slice(5)}/${month.slice(0, 4)}`);

  return {
    sources,
    target: { userId: target.id, name: target.name, hourlyRate },
    mergedWorkedMinutes: totalWorkedMinutes(entriesBySource.flat(), now),
    uncoveredMinutes: uncovered.totalMinutes,
    uncoveredAmount: round2(round2(uncovered.totalMinutes / 60) * hourlyRate),
    uncoveredFrom: uncovered.days[0]?.date ?? null,
    uncoveredTo: uncovered.days.at(-1)?.date ?? null,
    commissionMonthsAffected,
    blockers,
    warnings,
  };
}

export type MergeEmployeesResult =
  | {
      ok: true;
      targetName: string;
      sourceNames: string[];
      attendanceEntries: number;
      ledgerEntries: number;
      salesMoved: number;
    }
  | { ok: false; error: string };

/**
 * Junta cadastros duplicados num cadastro novo, sem apagar nada:
 * - ponto (com as correções) e lançamentos são COPIADOS — os antigos seguem iguais;
 * - vendas não podem ser copiadas: com `moveSales` passam para o destino junto
 *   com o vínculo de comissão já paga (senão a venda poderia ser paga de novo),
 *   guardando em `EmployeeMerge.movedSales` de quem era cada uma. Sem `moveSales`,
 *   ficam nos antigos, e os pagamentos de comissão também;
 * - caixa, estoque, OS e demais registros de operação ficam onde estão;
 * - horas que deixariam de ser pagas viram um lançamento pendente no destino;
 * - os antigos ficam arquivados e marcados, fora de listas e somas.
 * Tudo em uma transação; confere as contagens no fim e desfaz se não baterem.
 */
export async function mergeEmployees(
  ctx: { tenantId: string; createdById: string },
  input: EmployeeMergeInput
): Promise<MergeEmployeesResult> {
  const preview = await previewEmployeeMerge(ctx.tenantId, input);
  if ("error" in preview) return { ok: false, error: preview.error };
  if (preview.blockers.length > 0) return { ok: false, error: preview.blockers[0] };

  const { tenantId } = ctx;
  const targetId = preview.target.userId;
  const sourceIds = preview.sources.map((source) => source.userId);

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // Trava contra clique duplo: só um pedido consegue marcar os cadastros.
        const marked = await tx.user.updateMany({
          where: { tenantId, id: { in: sourceIds }, mergedIntoId: null },
          data: { active: false, mergedIntoId: targetId },
        });
        if (marked.count !== sourceIds.length) throw new Error("Esses cadastros já foram unificados.");

        const attendance = await tx.attendanceEntry.findMany({
          where: { tenantId, userId: { in: sourceIds } },
        });
        const corrections = await tx.attendanceCorrection.findMany({
          where: { tenantId, entry: { userId: { in: sourceIds } } },
        });
        const copiedCorrections = corrections.length;
        const entryIds = new Map(attendance.map((entry) => [entry.id, randomUUID()]));
        await tx.attendanceEntry.createMany({
          data: attendance.map((entry) => ({
            ...entry,
            id: entryIds.get(entry.id)!,
            userId: targetId,
          })),
        });
        await tx.attendanceCorrection.createMany({
          data: corrections.map((correction) => ({
            ...correction,
            id: randomUUID(),
            entryId: entryIds.get(correction.entryId)!,
          })),
        });

        const ledger = await tx.employeeLedgerEntry.findMany({
          where: {
            tenantId,
            userId: { in: sourceIds },
            ...(input.moveSales ? {} : { type: { not: "COMMISSION_PAYMENT" } }),
          },
        });
        const ledgerIds = new Map(ledger.map((entry) => [entry.id, randomUUID()]));
        await tx.employeeLedgerEntry.createMany({
          data: ledger.map((entry) => ({
            ...entry,
            id: ledgerIds.get(entry.id)!,
            userId: targetId,
            deductedInEntryId: null,
          })),
        });
        for (const entry of ledger) {
          const deductedIn = entry.deductedInEntryId && ledgerIds.get(entry.deductedInEntryId);
          if (deductedIn) {
            await tx.employeeLedgerEntry.update({
              where: { id: ledgerIds.get(entry.id)! },
              data: { deductedInEntryId: deductedIn },
            });
          }
        }

        let uncoveredCreated = 0;
        if (preview.uncoveredMinutes > 0) {
          const hours = round2(preview.uncoveredMinutes / 60);
          await tx.employeeLedgerEntry.create({
            data: {
              tenantId,
              userId: targetId,
              type: "HOURLY_PAYMENT",
              amount: preview.uncoveredAmount,
              description: `Horas não pagas dos cadastros unificados: ${hours}h × ${preview.target.hourlyRate.toFixed(2).replace(".", ",")} (${formatISODate(preview.uncoveredFrom!)} a ${formatISODate(preview.uncoveredTo!)})`,
              createdById: ctx.createdById,
            },
          });
          uncoveredCreated = 1;
        }

        let movedSales: { saleId: string; sellerId: string; assistantSellerId: string | null }[] = [];
        let movedCommissionLinks: { id: string; userId: string; entryId: string }[] = [];
        if (input.moveSales) {
          const links = await tx.commissionPaymentSale.findMany({
            where: { tenantId, userId: { in: sourceIds } },
            select: { id: true, userId: true, entryId: true },
          });
          movedCommissionLinks = links;
          const byEntry = new Map<string, string[]>();
          for (const link of links) byEntry.set(link.entryId, [...(byEntry.get(link.entryId) ?? []), link.id]);
          for (const [entryId, ids] of byEntry) {
            await tx.commissionPaymentSale.updateMany({
              where: { id: { in: ids } },
              data: { userId: targetId, entryId: ledgerIds.get(entryId) },
            });
          }

          const sales = await tx.sale.findMany({
            where: { tenantId, OR: [{ sellerId: { in: sourceIds } }, { assistantSellerId: { in: sourceIds } }] },
            select: { id: true, sellerId: true, assistantSellerId: true },
          });
          movedSales = sales.map((sale) => ({
            saleId: sale.id,
            sellerId: sale.sellerId,
            assistantSellerId: sale.assistantSellerId,
          }));
          // Vendedor e auxiliar viraram a mesma pessoa: a venda fica sem auxiliar.
          await tx.sale.updateMany({
            where: { tenantId, sellerId: { in: sourceIds }, assistantSellerId: { in: [...sourceIds, targetId] } },
            data: { assistantSellerId: null },
          });
          await tx.sale.updateMany({
            where: { tenantId, assistantSellerId: { in: sourceIds } },
            data: { assistantSellerId: targetId },
          });
          await tx.sale.updateMany({
            where: { tenantId, sellerId: { in: sourceIds } },
            data: { sellerId: targetId },
          });
        }

        const salesExpected = input.moveSales ? preview.sources.reduce((sum, source) => sum + source.sales, 0) : 0;
        const [attendanceCount, correctionCount, ledgerCount, salesCount, sourceAttendance] = await Promise.all([
          tx.attendanceEntry.count({ where: { tenantId, userId: targetId } }),
          tx.attendanceCorrection.count({ where: { tenantId, entry: { userId: targetId } } }),
          tx.employeeLedgerEntry.count({ where: { tenantId, userId: targetId } }),
          tx.sale.count({ where: { tenantId, sellerId: targetId } }),
          tx.attendanceEntry.count({ where: { tenantId, userId: { in: sourceIds } } }),
        ]);
        if (
          attendanceCount !== attendance.length ||
          sourceAttendance !== attendance.length ||
          correctionCount !== copiedCorrections ||
          ledgerCount !== ledger.length + uncoveredCreated ||
          salesCount !== salesExpected
        ) {
          throw new Error("A conferência final não bateu — nada foi alterado.");
        }

        await tx.employeeMerge.create({
          data: {
            tenantId,
            targetUserId: targetId,
            sourceUserIds: sourceIds,
            moveSales: input.moveSales,
            summary: {
              sources: preview.sources.map(({ userId, name, attendanceEntries, ledgerEntries, sales: count, salesTotal }) => ({
                userId,
                name,
                attendanceEntries,
                ledgerEntries,
                sales: count,
                salesTotal,
              })),
              copiedAttendanceEntries: attendance.length,
              copiedCorrections,
              copiedLedgerEntries: ledger.length,
              uncoveredMinutes: preview.uncoveredMinutes,
              uncoveredAmount: preview.uncoveredAmount,
              movedCommissionLinks,
            },
            movedSales,
            createdById: ctx.createdById,
          },
        });

        return {
          attendanceEntries: attendance.length,
          ledgerEntries: ledger.length + uncoveredCreated,
          salesMoved: salesExpected,
        };
      },
      { timeout: 120_000, maxWait: 15_000 }
    );

    return {
      ok: true,
      targetName: preview.target.name,
      sourceNames: preview.sources.map((source) => source.name),
      ...result,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Não foi possível unificar os cadastros." };
  }
}

export type EmployeeMergeRow = {
  id: string;
  createdAt: Date;
  moveSales: boolean;
  rows: ({ userId: string; name: string; isTarget: boolean } & Omit<EmployeeMergeCounts, "workedMinutes" | "commissionPayments">)[];
};

/** Unificações já feitas, com as contagens atuais de cada cadastro para conferir lado a lado. */
export async function listEmployeeMerges(tenantId: string): Promise<EmployeeMergeRow[]> {
  const merges = await prisma.employeeMerge.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, moveSales: true, targetUserId: true, sourceUserIds: true },
  });

  return Promise.all(
    merges.map(async (merge) => {
      const ids = [...merge.sourceUserIds, merge.targetUserId];
      const users = await prisma.user.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, name: true } });
      const rows = await Promise.all(
        ids.map(async (id) => {
          const counts = await countUserRecords(tenantId, id);
          return {
            userId: id,
            name: users.find((user) => user.id === id)?.name ?? "Colaborador",
            isTarget: id === merge.targetUserId,
            attendanceEntries: counts.attendanceEntries,
            ledgerEntries: counts.ledgerEntries,
            sales: counts.sales,
            salesTotal: counts.salesTotal,
          };
        })
      );
      return { id: merge.id, createdAt: merge.createdAt, moveSales: merge.moveSales, rows };
    })
  );
}
