/**
 * Unificação de cadastros duplicados: ponto e lançamentos copiados, cadastros
 * antigos guardados, vendas passadas só quando pedido e horas no mesmo dia
 * calculadas sem contar duas vezes.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  getEmployeeLedgerSummary,
  listEmployeesOwingPurchases,
} from "@/modules/employees/employee-ledger-service";
import { computeHourlyPaymentPreview } from "@/modules/employees/hourly-payment-service";
import { listEmployeeMerges, mergeEmployees, previewEmployeeMerge } from "@/modules/employees/employee-merge-service";

const SUBDOMAIN = "qa-employee-merge";

let tenantId: string;
let adminId: string;
let sourceA: string;
let sourceB: string;
let target: string;
let saleA: string;
let cashRegisterId: string;

const at = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`);

async function shift(userId: string, date: string, from: string, to: string) {
  await prisma.attendanceEntry.createMany({
    data: [
      { tenantId, userId, type: "CLOCK_IN", occurredAt: at(date, from) },
      { tenantId, userId, type: "CLOCK_OUT", occurredAt: at(date, to) },
    ],
  });
}

function merge(moveSales: boolean) {
  return mergeEmployees(
    { tenantId, createdById: adminId },
    { sourceUserIds: [sourceA, sourceB], targetUserId: target, moveSales }
  );
}

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  const tenant = await prisma.tenant.create({
    data: {
      name: "QA Unificação",
      tradeName: "QA Unificação",
      document: `qa-${Date.now()}`,
      phone: "(47) 3000-0000",
      subdomain: SUBDOMAIN,
      email: `admin@${SUBDOMAIN}.qa.test`,
    },
  });
  tenantId = tenant.id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `admin@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  adminId = admin.id;
  const register = await prisma.cashRegister.create({ data: { tenantId, openedById: adminId, openingAmount: 0 } });
  cashRegisterId = register.id;
});

beforeEach(async () => {
  await prisma.employeeMerge.deleteMany({ where: { tenantId } });
  await prisma.commissionPaymentSale.deleteMany({ where: { tenantId } });
  await prisma.sale.deleteMany({ where: { tenantId } });
  await prisma.attendanceEntry.deleteMany({ where: { tenantId } });
  await prisma.employeeLedgerEntry.deleteMany({ where: { tenantId } });
  await prisma.user.deleteMany({ where: { tenantId, role: "SELLER" } });

  const create = (name: string, hourlyRate: number) =>
    prisma.user.create({ data: { tenantId, name, passwordHash: "qa", role: "SELLER", hourlyRate } });
  sourceA = (await create("Robson", 10)).id;
  sourceB = (await create("Robson", 10)).id;
  target = (await create("Robson 2", 10)).id;

  await shift(sourceA, "2026-10-10", "08:00", "12:00");
  await shift(sourceB, "2026-10-10", "14:00", "18:00");
  await shift(sourceB, "2026-10-11", "08:00", "12:00");

  const entry = await prisma.attendanceEntry.findFirstOrThrow({ where: { userId: sourceB, type: "CLOCK_OUT" } });
  await prisma.attendanceCorrection.create({
    data: {
      tenantId,
      entryId: entry.id,
      correctedById: adminId,
      originalType: entry.type,
      originalOccurredAt: entry.occurredAt,
      newType: entry.type,
      newOccurredAt: entry.occurredAt,
      reason: "conferência",
    },
  });

  await prisma.employeeLedgerEntry.create({
    data: { tenantId, userId: sourceA, type: "ADVANCE", amount: 50, createdById: adminId },
  });
  await prisma.employeeLedgerEntry.create({
    data: { tenantId, userId: sourceB, type: "PURCHASE", amount: 30, createdById: adminId },
  });

  const sale = await prisma.sale.create({
    data: { tenantId, number: 1, cashRegisterId, sellerId: sourceA, subtotal: 100, total: 100, status: "COMPLETED" },
  });
  saleA = sale.id;
});

describe("mergeEmployees", () => {
  it("cobre todos os campos de colaborador conhecidos no schema", () => {
    // Campo novo apontando para User: decidir se a unificação copia, passa ou deixa onde está.
    const schema = readFileSync("prisma/schema.prisma", "utf8");
    const relations = schema.match(/^\s+\w+\s+User\??\s+@relation\(/gm) ?? [];
    // 43 → 46 (Expositores): DisplayMovement.user, DisplaySettlement.user e
    // RestockRequest.handledBy registram quem operou — ficam no cadastro antigo,
    // como as movimentações de caixa (a unificação não apaga o cadastro).
    // 46 → 48 (Rede de Expositores v2): DisplayOccurrence.user e SettlementPayment.user
    // também só registram quem operou — mesma regra, ficam no cadastro antigo.
    // 48 → 49 (notificações no celular): PushSubscription.user é o aparelho do login — fica no cadastro antigo.
    expect(relations).toHaveLength(49);
  });

  it("copia ponto e lançamentos e deixa os dados dos cadastros antigos iguais", async () => {
    const result = await merge(false);
    expect(result).toMatchObject({ ok: true, attendanceEntries: 6, ledgerEntries: 2, salesMoved: 0 });

    expect(await prisma.attendanceEntry.count({ where: { userId: target } })).toBe(6);
    expect(await prisma.attendanceCorrection.count({ where: { entry: { userId: target } } })).toBe(1);
    expect(await prisma.attendanceEntry.count({ where: { userId: sourceA } })).toBe(2);
    expect(await prisma.attendanceEntry.count({ where: { userId: sourceB } })).toBe(4);
    expect(await prisma.employeeLedgerEntry.count({ where: { userId: sourceA } })).toBe(1);
    expect(await prisma.sale.count({ where: { sellerId: sourceA } })).toBe(1);
    expect(await prisma.sale.count({ where: { sellerId: target } })).toBe(0);
  });

  it("soma os turnos do mesmo dia no cadastro novo", async () => {
    await merge(false);
    const preview = await computeHourlyPaymentPreview(tenantId, target, { from: "2026-10-10", to: "2026-10-11" });
    expect(preview.days).toEqual([
      { date: "2026-10-10", workedMinutes: 480, incomplete: false, open: false },
      { date: "2026-10-11", workedMinutes: 240, incomplete: false, open: false },
    ]);
    expect(preview.amount).toBe(120);
  });

  it("cadastros antigos ficam arquivados, marcados e fora das somas", async () => {
    await merge(false);
    const sources = await prisma.user.findMany({ where: { id: { in: [sourceA, sourceB] } } });
    expect(sources.every((user) => !user.active && user.mergedIntoId === target)).toBe(true);

    const summary = await getEmployeeLedgerSummary(tenantId);
    expect(summary.map((row) => row.userId)).toEqual([target]);
    expect(summary[0].totalPending).toBe(80);

    const owing = await listEmployeesOwingPurchases(tenantId);
    expect(owing.map((row) => row.userId)).toEqual([target]);
  });

  it("Robson 2 pode bater ponto e os cadastros antigos não aparecem como ativos", async () => {
    await merge(false);
    const active = await prisma.user.findMany({ where: { tenantId, active: true, role: "SELLER" } });
    expect(active.map((user) => user.id)).toEqual([target]);
  });

  it("com moveSales, a venda e a comissão já paga passam e a origem fica registrada", async () => {
    const payment = await prisma.employeeLedgerEntry.create({
      data: { tenantId, userId: sourceA, type: "COMMISSION_PAYMENT", amount: 5, status: "PAID", createdById: adminId },
    });
    await prisma.commissionPaymentSale.create({
      data: { tenantId, userId: sourceA, entryId: payment.id, saleId: saleA, amount: 5 },
    });

    expect(await merge(true)).toMatchObject({ ok: true, salesMoved: 1, ledgerEntries: 3 });

    expect((await prisma.sale.findUniqueOrThrow({ where: { id: saleA } })).sellerId).toBe(target);
    const link = await prisma.commissionPaymentSale.findUniqueOrThrow({
      where: { saleId: saleA },
      include: { entry: true },
    });
    expect(link.userId).toBe(target);
    expect(link.entry.userId).toBe(target);

    const record = await prisma.employeeMerge.findFirstOrThrow({ where: { tenantId } });
    expect(record.movedSales).toEqual([{ saleId: saleA, sellerId: sourceA, assistantSellerId: null }]);
  });

  it("sem moveSales, pagamento de comissão não é copiado", async () => {
    await prisma.employeeLedgerEntry.create({
      data: { tenantId, userId: sourceA, type: "COMMISSION_PAYMENT", amount: 5, status: "PAID", createdById: adminId },
    });
    expect(await merge(false)).toMatchObject({ ok: true, ledgerEntries: 2 });
  });

  it("vendedor e auxiliar que viram a mesma pessoa deixam a venda sem auxiliar", async () => {
    await prisma.sale.update({ where: { id: saleA }, data: { assistantSellerId: sourceB } });
    await merge(true);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleA } });
    expect(sale.sellerId).toBe(target);
    expect(sale.assistantSellerId).toBeNull();
  });

  it("horas de um cadastro antes do último pagamento do outro viram lançamento pendente", async () => {
    await prisma.employeeLedgerEntry.create({
      data: {
        tenantId,
        userId: sourceA,
        type: "HOURLY_PAYMENT",
        amount: 40,
        status: "PAID",
        hourlyPeriodFrom: new Date("2026-10-10T12:00:00Z"),
        hourlyPeriodTo: new Date("2026-10-31T12:00:00Z"),
        createdById: adminId,
      },
    });

    const preview = await previewEmployeeMerge(tenantId, { sourceUserIds: [sourceA, sourceB], targetUserId: target });
    if ("error" in preview) throw new Error(preview.error);
    expect(preview.uncoveredMinutes).toBe(480);
    expect(preview.uncoveredAmount).toBe(80);

    await merge(false);
    const pending = await prisma.employeeLedgerEntry.findFirstOrThrow({
      where: { userId: target, type: "HOURLY_PAYMENT", status: "PENDING" },
    });
    expect(Number(pending.amount)).toBe(80);
    expect(pending.hourlyPeriodTo).toBeNull();
  });

  it("bloqueia destino com dados, repetição e valor por hora zerado com horas a lançar", async () => {
    await shift(target, "2026-10-12", "08:00", "09:00");
    expect(await merge(false)).toMatchObject({ ok: false });
    await prisma.attendanceEntry.deleteMany({ where: { userId: target } });

    await prisma.user.update({ where: { id: target }, data: { hourlyRate: 0 } });
    await prisma.employeeLedgerEntry.create({
      data: {
        tenantId,
        userId: sourceA,
        type: "HOURLY_PAYMENT",
        amount: 40,
        status: "PAID",
        hourlyPeriodFrom: new Date("2026-10-10T12:00:00Z"),
        hourlyPeriodTo: new Date("2026-10-31T12:00:00Z"),
        createdById: adminId,
      },
    });
    expect(await merge(false)).toMatchObject({ ok: false });
    await prisma.user.update({ where: { id: target }, data: { hourlyRate: 10 } });

    expect(await merge(false)).toMatchObject({ ok: true });
    expect(await merge(false)).toMatchObject({ ok: false });
    expect(await prisma.attendanceEntry.count({ where: { userId: target } })).toBe(6);
  });

  it("lista a unificação com as contagens para conferir", async () => {
    await merge(true);
    const [row] = await listEmployeeMerges(tenantId);
    const novo = row.rows.find((item) => item.isTarget);
    expect(novo).toMatchObject({ attendanceEntries: 6, ledgerEntries: 2, sales: 1, salesTotal: 100 });
  });
});
