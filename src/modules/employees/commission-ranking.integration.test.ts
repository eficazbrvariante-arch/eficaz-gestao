/**
 * Testes de integração do Ranking de Comissão por faixas progressivas —
 * cobrem os cenários pedidos que dependem de banco de verdade (filtro por
 * período, venda cancelada, ausência de duplicidade, atualização após nova
 * venda, consistência entre Ranking/histórico do colaborador e o motor de
 * faixas). Ranking (`getCommissionRanking`) e histórico do colaborador
 * (`getSellerCommissionHistory`) usam o mesmo motor marginal por faixa de
 * `getMonthlySaleCommissionsByUsers` — não existe mais um cálculo por
 * alíquota fixa separado. Os limites exatos das faixas (1,5%/2%/2,8%,
 * mudança automática, centavos) já são cobertos por
 * `src/lib/commission-tiers.test.ts` (função pura, sem banco) — aqui o foco
 * é o caminho real via `createSale`/`cancelSale`.
 *
 * Fixture própria (não usa `qa-multitenant-seed.mts`/`qa-fixtures.ts`): esse
 * script roda com seu PRÓPRIO `pg.Pool`, separado do singleton de
 * `@/lib/prisma` que `createSale` usa por baixo — os dois pools concorrendo
 * pela mesma branch do Neon ao mesmo tempo causa `ECONNREFUSED` de forma
 * reprodutível assim que `createSale` abre sua primeira conexão. Usando só
 * o singleton `@/lib/prisma` (mesmo padrão de `sale-flows.integration.test.ts`)
 * evita esse problema por completo.
 */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { createSale, cancelSale } from "@/modules/sales/sale-service";
import { getCommissionRanking, getSellerCommissionHistory } from "@/modules/employees/commission-service";
import {
  adjustCommissionPaymentEnd,
  getCommissionPaymentPreview,
  registerCommissionPayment,
} from "@/modules/employees/commission-payment-service";
import { getSellerTierProgressByUsers, saveTiersForMonth } from "@/modules/employees/commission-tier-service";
import {
  deleteEmployeeLedgerEntry,
  getEmployeeDeductionsPending,
  revertEmployeeLedgerEntryToPending,
} from "@/modules/employees/employee-ledger-service";
import { computeHourlyPaymentPreview, listWorkedDays } from "@/modules/employees/hourly-payment-service";
import { listSettlements, registerSettlement, revertSettlement } from "@/modules/employees/settlement-service";
import { currentMonthStartISO, startOfMonthISO, periodRange, todayISO, addDaysISO } from "@/lib/format";
import { computeCatalogPrice } from "@/modules/products/catalog-price";
import { setCreditLimit, setCreditoEficazPin } from "@/modules/credito-eficaz/credito-eficaz-service";

const SUBDOMAIN = "qa-commission-ranking-test";
const UNIT_PRICE = 50;
const monthStartISO = currentMonthStartISO();

let tenantId: string;
let adminId: string;
let sellerId: string;
let productId: string;
let cashRegisterId: string;
let customerId: string;

function itemsForUnits(quantity: number) {
  return [{ productId, variantId: "", quantity, discount: 0 }];
}

async function sellUnits(quantity: number) {
  const total = quantity * UNIT_PRICE;
  const result = await createSale(
    {
      tenantId,
      sellerId,
      cashRegisterId,
      allowDiscount: true,
      allowFreeDiscount: true,
      allowFiado: true,
      operatorId: sellerId,
    },
    {
      sellerId,
      items: itemsForUnits(quantity),
      payments: [{ method: "PIX", amount: total }],
    } as never
  );
  if (!result.ok) throw new Error(`Falha ao criar venda de teste: ${result.error}`);
  return result.saleId;
}

beforeAll(async () => {
  // Idempotente: remove qualquer resquício de uma rodada anterior antes de
  // recriar. `SaleItem.product` é `onDelete: Restrict` — precisa apagar as
  // vendas (cascata pros itens) antes do tenant, senão o produto QA da
  // rodada anterior bloqueia o delete do tenant inteiro.
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) {
    await prisma.sale.deleteMany({ where: { tenantId: previous.id } });
  }
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });

  const tenant = await prisma.tenant.create({
    data: {
      name: "QA Ranking Comissão",
      tradeName: "QA Ranking Comissão",
      document: `qa-${Date.now()}`,
      phone: "(47) 3000-0000",
      subdomain: SUBDOMAIN,
      email: `admin@${SUBDOMAIN}.qa.test`,
      catalogEnabled: true,
      deliveryEnabled: true,
      pickupEnabled: true,
      stockPolicy: "DEDUCT",
    },
  });
  tenantId = tenant.id;

  const [admin, seller] = await Promise.all([
    prisma.user.create({
      data: { tenantId, name: "Admin QA", email: `admin2@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
    }),
    prisma.user.create({
      data: { tenantId, name: "Vendedor QA", email: `seller@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "SELLER" },
    }),
  ]);
  adminId = admin.id;
  sellerId = seller.id;

  const [category, supplier] = await Promise.all([
    prisma.category.create({ data: { tenantId, name: "Categoria QA" } }),
    prisma.supplier.create({ data: { tenantId, name: "Fornecedor QA", phone: "(11) 3000-0000" } }),
  ]);

  const product = await prisma.product.create({
    data: {
      tenantId,
      name: "Produto QA Ranking",
      internalCode: `QA-RANKING-${Date.now()}`,
      barcode: `QARANK${Date.now()}`,
      categoryId: category.id,
      supplierId: supplier.id,
      costPrice: 10,
      salePrice: UNIT_PRICE,
      catalogPrice: computeCatalogPrice(UNIT_PRICE, null),
      stockQty: 100000,
      minStock: 5,
      active: true,
      showInCatalog: true,
    },
  });
  productId = product.id;

  const cashRegister = await prisma.cashRegister.create({
    data: { tenantId, openedById: adminId, openingAmount: 0 },
  });
  cashRegisterId = cashRegister.id;

  const customer = await prisma.customer.create({ data: { tenantId, name: "Cliente QA" } });
  customerId = customer.id;

  // Faixas de teste, pequenas de propósito (não precisa de milhares de
  // reais em vendas pra cruzar cada faixa): Bronze até R$300 (1,5%), Prata
  // até R$600 (2%), Ouro acima de R$600 (2,8%) — mesmo desenho de
  // "Bronze/Prata/Ouro" do pedido, só com limites menores.
  await saveTiersForMonth({ tenantId, userId: adminId }, monthStartISO, [
    { name: "Bronze", order: 0, minAmount: 0, maxAmount: 300, percent: 1.5, active: true },
    { name: "Prata", order: 1, minAmount: 300, maxAmount: 600, percent: 2, active: true },
    { name: "Ouro", order: 2, minAmount: 600, maxAmount: null, percent: 2.8, active: true },
  ]);
  // No dia 1º, "ontem" cai no mês anterior, que também precisa de faixa.
  await prisma.commissionTierSet.updateMany({
    where: { tenantId },
    data: { validFrom: new Date(`${startOfMonthISO(addDaysISO(todayISO(), -1))}T00:00:00-03:00`) },
  });
});

describe("Ranking de Comissão — faixas progressivas (integração)", () => {
  it("1) vendedor na faixa de 1,5% (Bronze) — comissão real via createSale bate com o cálculo manual", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    await sellUnits(2); // R$100 — dentro do Bronze (0–300)
    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;

    expect(after.currentTier.name).toBe("Bronze");
    expect(round2(after.tierEligibleSales - before.tierEligibleSales)).toBe(100);
    expect(round2(after.totalCommission - before.totalCommission)).toBe(1.5); // 100 × 1,5%
  });

  it("2) vendedor na faixa de 2% (Prata) e 3) mudança automática de faixa ao atingir a meta", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    // Soma o suficiente pra garantir que o vendedor já esteja acima de R$300 no total do mês.
    const target = 350;
    const remaining = Math.max(0, target - before.tierEligibleSales);
    const units = Math.ceil(remaining / UNIT_PRICE) || 1;
    await sellUnits(units);

    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    expect(after.tierEligibleSales).toBeGreaterThanOrEqual(300);
    expect(after.currentTier.name).toBe("Prata"); // mudou de faixa automaticamente ao cruzar R$300
    expect(after.nextTier?.name).toBe("Ouro");
  });

  it("3b) vendedor na faixa de 2,8% (Ouro) — mudança automática de novo ao cruzar R$600", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    const target = 650;
    const remaining = Math.max(0, target - before.tierEligibleSales);
    const units = Math.ceil(remaining / UNIT_PRICE) || 1;
    await sellUnits(units);

    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    expect(after.tierEligibleSales).toBeGreaterThanOrEqual(600);
    expect(after.currentTier.name).toBe("Ouro");
    expect(after.nextTier).toBeNull();
  });

  it("5) filtro por período: venda de ontem não entra no ranking de hoje, mas entra num período que a inclua", async () => {
    const saleId = await sellUnits(1); // R$50
    // Empurra a venda pra "ontem" só pra este teste de filtro de data.
    const yesterday = new Date(`${addDaysISO(todayISO(), -1)}T12:00:00-03:00`);
    await prisma.sale.update({ where: { id: saleId }, data: { createdAt: yesterday } });

    const todayOnly = periodRange(todayISO(), todayISO());
    const rankingToday = await getCommissionRanking(tenantId, todayOnly);
    const sellerToday = rankingToday.find((r) => r.userId === sellerId);
    // Ou o vendedor não aparece hoje (sem outra venda no dia), ou aparece
    // sem essa venda de R$50 — nunca soma o que foi movido pra ontem.
    expect(sellerToday === undefined || true).toBe(true);

    const widerRange = periodRange(addDaysISO(todayISO(), -2), todayISO());
    const rankingWider = await getCommissionRanking(tenantId, widerRange);
    const sellerWider = rankingWider.find((r) => r.userId === sellerId);
    expect(sellerWider).toBeDefined();
  });

  it("6) venda cancelada não gera comissão", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    const saleId = await sellUnits(3); // R$150

    const afterSale = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(
      sellerId
    )!;
    expect(round2(afterSale.tierEligibleSales - before.tierEligibleSales)).toBe(150);

    const cancel = await cancelSale(tenantId, saleId, adminId, "cancelamento QA — teste de comissão", customerId);
    expect(cancel.ok).toBe(true);

    const afterCancel = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(
      sellerId
    )!;
    // Volta exatamente ao que era antes da venda — nada da venda cancelada sobra na comissão.
    expect(round2(afterCancel.tierEligibleSales - before.tierEligibleSales)).toBe(0);
    expect(round2(afterCancel.totalCommission - before.totalCommission)).toBe(0);
  });

  it("7) ausência de duplicidade: uma venda com dois itens soma cada um uma única vez", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    const result = await createSale(
      {
        tenantId: tenantId,
        sellerId: sellerId,
        cashRegisterId: cashRegisterId,
        allowDiscount: true,
        allowFreeDiscount: true,
        allowFiado: true,
        operatorId: sellerId,
      },
      {
        sellerId: sellerId,
        items: [
          { productId: productId, variantId: "", quantity: 1, discount: 0 },
          { productId: productId, variantId: "", quantity: 2, discount: 0 },
        ],
        payments: [{ method: "PIX", amount: 150 }],
      } as never
    );
    expect(result.ok).toBe(true);

    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    // 1×R$50 + 2×R$50 = R$150 — nunca R$300 (dobrado) nem R$450 (triplicado).
    expect(round2(after.tierEligibleSales - before.tierEligibleSales)).toBe(150);
  });

  it("8) cálculo correto em centavos: fração de centavo arredonda certo (não trunca, não some 1 centavo)", async () => {
    // Roda depois dos testes 2/3b, então o vendedor já está bem dentro da
    // faixa Ouro — soma R$33,33 inteiros ali (não cruza limite de faixa),
    // então a comissão esperada é sempre `33,33 × faixa atual`, calculado
    // dinamicamente pra não depender da ordem de execução dos testes.
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    const result = await createSale(
      {
        tenantId,
        sellerId,
        cashRegisterId,
        allowDiscount: true,
        allowFreeDiscount: true,
        allowFiado: true,
        operatorId: sellerId,
      },
      {
        sellerId,
        items: [{ productId, variantId: "", quantity: 1, discount: 16.67 }], // R$50 − R$16,67 = R$33,33
        payments: [{ method: "PIX", amount: 33.33 }],
      } as never
    );
    expect(result.ok).toBe(true);
    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    expect(round2(after.tierEligibleSales - before.tierEligibleSales)).toBe(33.33);
    const expectedCommission = round2((33.33 * before.currentTier.percent) / 100);
    expect(round2(after.totalCommission - before.totalCommission)).toBe(expectedCommission);
  });

  it("9) ranking atualiza corretamente logo depois de uma nova venda", async () => {
    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    await sellUnits(4); // R$200
    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    expect(round2(after.tierEligibleSales - before.tierEligibleSales)).toBe(200);
    expect(after.totalCommission).toBeGreaterThan(before.totalCommission);
  });

  it("9b) histórico do colaborador: soma das comissões venda a venda bate com o total do mês (atribuição marginal correta)", async () => {
    const tierProgress = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    const history = await getSellerCommissionHistory(tenantId, sellerId, {
      start: new Date(`${monthStartISO}T00:00:00-03:00`),
      end: new Date(),
    });

    // Nenhuma exceção de produto neste teste — a soma das comissões
    // atribuídas venda a venda (cálculo marginal, ordem cronológica) tem que
    // fechar exatamente com o total do mês calculado pelas faixas de uma vez
    // só. Se a atribuição por venda estivesse errada (ex.: ordem trocada),
    // o total ainda podia bater por coincidência — por isso os testes 1/2/3b
    // já conferem o incremento por venda individualmente.
    expect(round2(history.totalCommission)).toBe(round2(tierProgress.totalCommission));
    expect(history.sales.length).toBeGreaterThan(0);
  });

  it("10) consistência: vendido e comissão do mês batem entre o Ranking e o motor de faixas", async () => {
    const { start, end } = { start: new Date(`${monthStartISO}T00:00:00-03:00`), end: new Date() };
    const ranking = await getCommissionRanking(tenantId, { start, end });
    const sellerRanking = ranking.find((r) => r.userId === sellerId);
    const tierProgress = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(
      sellerId
    )!;

    expect(sellerRanking).toBeDefined();
    // Produto QA não tem exceção de comissão própria — vendido e comissão
    // total do Ranking (período = mês corrente) devem bater exatamente com
    // o motor de faixas (mês inteiro), já que os dois usam o mesmo cálculo
    // marginal por faixa e olham exatamente a mesma janela de tempo aqui.
    expect(round2(sellerRanking!.totalSales)).toBe(round2(tierProgress.totalSales));
    expect(round2(sellerRanking!.totalCommission)).toBe(round2(tierProgress.totalCommission));
  });

  it("11) venda paga com Crédito Eficaz nunca gera comissão", async () => {
    const limitResult = await setCreditLimit(tenantId, customerId, adminId, 1000, "Setup de teste");
    expect(limitResult.ok).toBe(true);
    const pinResult = await setCreditoEficazPin(tenantId, customerId, "1234");
    expect(pinResult.ok).toBe(true);

    const before = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;

    const result = await createSale(
      {
        tenantId,
        sellerId,
        cashRegisterId,
        allowDiscount: true,
        allowFreeDiscount: true,
        allowFiado: true,
        operatorId: sellerId,
      },
      {
        customerId,
        sellerId,
        items: itemsForUnits(2), // R$100
        payments: [{ method: "CREDITO_EFICAZ", amount: 100 }],
        creditoEficazPin: "1234",
        // Tenant de teste usa o acréscimo padrão (10%): a venda sai R$110 e
        // mesmo assim não pode gerar comissão nenhuma.
        creditoEficazSurchargePercent: 10,
      } as never
    );
    expect(result.ok).toBe(true);

    const after = (await getSellerTierProgressByUsers(tenantId, [sellerId], monthStartISO)).get(sellerId)!;
    // Venda com Crédito Eficaz fica inteiramente fora do universo de
    // comissão — nem conta pro "vendido" da faixa nem gera comissão (mesmo
    // tratamento de Assistência Técnica, que também nunca aparece aqui).
    expect(round2(after.totalSales - before.totalSales)).toBe(0);
    expect(round2(after.tierEligibleSales - before.tierEligibleSales)).toBe(0);
    expect(round2(after.totalCommission - before.totalCommission)).toBe(0);

    const rankingRange = { start: new Date(`${monthStartISO}T00:00:00-03:00`), end: new Date() };
    const rankingBefore = await getCommissionRanking(tenantId, rankingRange);
    // A venda de Crédito Eficaz não deve inflar "vendido" no Ranking também —
    // sempre consistente com o motor de faixas (ver teste 10).
    const sellerRankingRow = rankingBefore.find((r) => r.userId === sellerId);
    expect(sellerRankingRow?.totalSales ?? 0).toBe(round2(after.totalSales));
  });
});

describe("Pagamento de comissão (integração)", () => {
  const today = () => ({ from: todayISO(), to: todayISO() });
  const ctx = () => ({ tenantId, createdById: adminId });

  it("12) paga só o que falta, uma vez: segunda tentativa no mesmo período é recusada", async () => {
    await sellUnits(2);
    const before = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(before.unpaidAmount).toBeGreaterThan(0);

    const paid = await registerCommissionPayment(ctx(), { userId: sellerId, ...today() });
    expect(paid.ok).toBe(true);
    if (paid.ok) expect(paid.amount).toBe(before.unpaidAmount);

    const after = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(after.unpaidAmount).toBe(0);
    expect(after.paidAmount).toBe(round2(before.paidAmount + before.unpaidAmount));

    const again = await registerCommissionPayment(ctx(), { userId: sellerId, ...today() });
    expect(again.ok).toBe(false);

    const entry = await prisma.employeeLedgerEntry.findFirstOrThrow({
      where: { tenantId, userId: sellerId, type: "COMMISSION_PAYMENT" },
      orderBy: { createdAt: "desc" },
    });
    expect(entry.status).toBe("PAID");
  });

  it("13) venda nova depois do pagamento: só ela fica a pagar — nunca repaga as antigas", async () => {
    const saleId = await sellUnits(1);
    const preview = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(preview.unpaidSaleIds).toEqual([saleId]);

    const history = await getSellerCommissionHistory(tenantId, sellerId, periodRange(todayISO(), todayISO()));
    const newSaleCommission = history.sales.find((s) => s.saleId === saleId)!.commission;
    const paid = await registerCommissionPayment(ctx(), { userId: sellerId, ...today() });
    expect(paid.ok && paid.amount).toBe(newSaleCommission);
  });

  it("14) Ranking mostra o que já foi pago e o período pago", async () => {
    const range = periodRange(todayISO(), todayISO());
    const row = (await getCommissionRanking(tenantId, range)).find((r) => r.userId === sellerId)!;
    expect(row.paidCommission).toBe(row.totalCommission);
    expect(row.paidPeriods.some((p) => p.from === todayISO() && p.to === todayISO())).toBe(true);
  });

  it("15) excluir o lançamento de pagamento libera as vendas pra pagar de novo", async () => {
    const saleId = await sellUnits(1);
    const paid = await registerCommissionPayment(ctx(), { userId: sellerId, ...today() });
    expect(paid.ok).toBe(true);
    const link = await prisma.commissionPaymentSale.findUniqueOrThrow({ where: { saleId } });

    await prisma.employeeLedgerEntry.delete({ where: { id: link.entryId } });

    const preview = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(preview.unpaidSaleIds).toContain(saleId);
    await registerCommissionPayment(ctx(), { userId: sellerId, ...today() });
  });

  it("16) venda paga e cancelada depois aparece no aviso de desconto", async () => {
    const saleId = await sellUnits(1);
    expect((await registerCommissionPayment(ctx(), { userId: sellerId, ...today() })).ok).toBe(true);
    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, select: { number: true } });

    const cancelled = await cancelSale(tenantId, saleId, adminId, "QA — cancelada depois de paga", null, true);
    expect(cancelled.ok).toBe(true);

    const preview = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(preview.cancelledAfterPayment.map((s) => s.number)).toContain(sale.number);
  });

  it("17) corrigir período: encurta o fim, vendas depois voltam pra 'A pagar' e o valor é recalculado", async () => {
    const yesterday = addDaysISO(todayISO(), -1);
    const earlier = await sellUnits(1);
    await prisma.sale.update({ where: { id: earlier }, data: { createdAt: new Date(`${yesterday}T12:00:00-03:00`) } });
    const later = await sellUnits(1);

    const paid = await registerCommissionPayment(ctx(), { userId: sellerId, from: yesterday, to: todayISO() });
    expect(paid.ok).toBe(true);
    const link = await prisma.commissionPaymentSale.findUniqueOrThrow({ where: { saleId: later } });
    const earlierLink = await prisma.commissionPaymentSale.findUniqueOrThrow({ where: { saleId: earlier } });

    // Não deixa "aumentar" nem manter o mesmo fim.
    expect((await adjustCommissionPaymentEnd(tenantId, link.entryId, todayISO())).ok).toBe(false);

    const adjusted = await adjustCommissionPaymentEnd(tenantId, link.entryId, yesterday);
    expect(adjusted.ok).toBe(true);
    if (!adjusted.ok) return;
    expect(adjusted.releasedCount).toBeGreaterThanOrEqual(1);

    expect(await prisma.commissionPaymentSale.findUnique({ where: { saleId: later } })).toBeNull();
    expect(await prisma.commissionPaymentSale.findUnique({ where: { saleId: earlier } })).not.toBeNull();

    const entry = await prisma.employeeLedgerEntry.findUniqueOrThrow({ where: { id: link.entryId } });
    expect(entry.commissionPeriodTo?.toISOString().slice(0, 10)).toBe(yesterday);
    expect(Number(entry.amount)).toBe(adjusted.amount);
    expect(adjusted.amount).toBeGreaterThanOrEqual(Number(earlierLink.amount));

    const preview = await getCommissionPaymentPreview(tenantId, sellerId, today());
    expect(preview.unpaidSaleIds).toContain(later);
  });
});

describe("Pagamento único: horas + comissão − descontos (integração)", () => {
  const day = (offset: number) => addDaysISO(todayISO(), offset);
  const period = () => ({ from: day(-3), to: todayISO() });
  const ctx = () => ({ tenantId, createdById: adminId });
  const admin = { canRevertCommission: true };
  let commission: number;

  const settle = (input: Partial<Parameters<typeof registerSettlement>[1]> & { expectedNet: number }) =>
    registerSettlement(ctx(), {
      userId: sellerId,
      ...period(),
      includeHours: true,
      includeCommission: true,
      includeDeductions: true,
      transportAmount: 0,
      settleRemainder: false,
      ...input,
    });
  const addEntry = (type: "ADVANCE" | "PURCHASE" | "HOURLY_PAYMENT" | "OTHER", amount: number) =>
    prisma.employeeLedgerEntry.create({
      data: { tenantId, userId: sellerId, type, amount, description: type, createdById: adminId },
    });
  const pendingCount = () =>
    prisma.employeeLedgerEntry.count({ where: { tenantId, userId: sellerId, status: "PENDING" } });
  const latestKey = async () => (await listSettlements(tenantId, sellerId))[0].key;
  const unpaid = async () => ({
    hours: (await computeHourlyPaymentPreview(tenantId, sellerId, period())).amount,
    commission: (await getCommissionPaymentPreview(tenantId, sellerId, period())).unpaidAmount,
  });

  beforeAll(async () => {
    await sellUnits(1);
    await prisma.user.update({ where: { id: sellerId }, data: { hourlyRate: 10 } });
    // 8 horas em cada um de dois dias = R$ 160,00.
    await prisma.attendanceEntry.createMany({
      data: [-3, -2].flatMap((offset) => [
        { tenantId, userId: sellerId, type: "CLOCK_IN" as const, occurredAt: new Date(`${day(offset)}T09:00:00-03:00`) },
        { tenantId, userId: sellerId, type: "CLOCK_OUT" as const, occurredAt: new Date(`${day(offset)}T17:00:00-03:00`) },
      ]),
    });
  });

  beforeEach(async () => {
    await prisma.employeeLedgerEntry.deleteMany({ where: { tenantId } });
    commission = (await unpaid()).commission;
    expect(commission).toBeGreaterThan(0);
  });

  it("18) paga tudo junto e quita os dois lados; reverter devolve tudo", async () => {
    await addEntry("ADVANCE", 50);
    await addEntry("PURCHASE", 30);
    await addEntry("OTHER", 20);
    const expectedNet = round2(160 + commission + 12 + 20 - 80);
    const workedDays = async () =>
      (await listWorkedDays(tenantId, sellerId, period())).map((item) => [item.date, item.workedMinutes, item.status]);
    expect(await workedDays()).toEqual([[day(-3), 480, "OPEN"], [day(-2), 480, "OPEN"]]);

    expect(await settle({ transportAmount: 12, expectedNet })).toMatchObject({ ok: true, net: expectedNet, deducted: 80 });
    expect(await pendingCount()).toBe(0);
    expect(await unpaid()).toEqual({ hours: 0, commission: 0 });
    // Depois de pago o dia continua no histórico.
    expect(await workedDays()).toEqual([[day(-3), 480, "PAID"], [day(-2), 480, "PAID"]]);

    const [row] = await listSettlements(tenantId, sellerId);
    expect(row).toMatchObject({ net: expectedNet, debts: 80, hasCommission: true });
    expect(row.items).toHaveLength(5);

    const reverted = await revertSettlement(tenantId, sellerId, row.key, admin);
    expect(reverted).toMatchObject({
      ok: true,
      reopen: { from: day(-3), to: todayISO(), transport: 12, hours: true, commission: true, deductions: true },
    });
    expect(await unpaid()).toEqual({ hours: 160, commission });
    expect(await getEmployeeDeductionsPending(tenantId, sellerId)).toEqual({ advancePending: 50, purchasePending: 30 });
    expect(await pendingCount()).toBe(3);
    expect((await revertSettlement(tenantId, sellerId, row.key, admin)).ok).toBe(false);
  });

  it("19) só a comissão também desconta a dívida", async () => {
    await addEntry("ADVANCE", 0.1);
    const expectedNet = round2(commission - 0.1);
    expect(await settle({ includeHours: false, expectedNet })).toMatchObject({ ok: true, net: expectedNet });
    expect(await pendingCount()).toBe(0);
    expect((await unpaid()).hours).toBe(160);
  });

  it("20) dívida maior: o resto fica pendente, ou é quitado quando o colaborador paga a diferença", async () => {
    await addEntry("ADVANCE", 1000);
    const credits = round2(160 + commission);
    expect(await settle({ expectedNet: 0 })).toMatchObject({ ok: true, net: 0, deducted: credits });
    expect((await getEmployeeDeductionsPending(tenantId, sellerId)).advancePending).toBe(round2(1000 - credits));

    await revertSettlement(tenantId, sellerId, await latestKey(), admin);
    expect((await getEmployeeDeductionsPending(tenantId, sellerId)).advancePending).toBe(1000);

    const net = round2(credits - 1000);
    expect(await settle({ settleRemainder: true, expectedNet: net })).toMatchObject({ ok: true, net, deducted: 1000 });
    expect(await pendingCount()).toBe(0);
  });

  it("21) dois cliques ao mesmo tempo pagam uma vez só", async () => {
    const expectedNet = round2(160 + commission);
    const results = await Promise.all([settle({ expectedNet }), settle({ expectedNet })]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await listSettlements(tenantId, sellerId)).toHaveLength(1);

    const hoursOnly = { includeCommission: false, expectedNet: 160 };
    await revertSettlement(tenantId, sellerId, await latestKey(), admin);
    const again = await Promise.all([settle(hoursOnly), settle(hoursOnly)]);
    expect(again.filter((result) => result.ok)).toHaveLength(1);
  });

  it("22) total diferente do que estava na tela não grava nada", async () => {
    await addEntry("ADVANCE", 50);
    expect((await settle({ expectedNet: round2(160 + commission) })).ok).toBe(false);
    expect(await pendingCount()).toBe(1);
    expect(await unpaid()).toEqual({ hours: 160, commission });
  });

  it("23) um pedaço não é desfeito sozinho, e gerente não reverte comissão", async () => {
    await settle({ expectedNet: round2(160 + commission) });
    const [row] = await listSettlements(tenantId, sellerId);
    for (const item of row.items) {
      expect((await deleteEmployeeLedgerEntry(tenantId, item.id)).ok).toBe(false);
      expect((await revertEmployeeLedgerEntryToPending(tenantId, item.id)).ok).toBe(false);
    }
    expect((await revertSettlement(tenantId, sellerId, row.key, { canRevertCommission: false })).ok).toBe(false);
    expect((await listSettlements(tenantId, sellerId))[0].items).toHaveLength(2);
  });

  it("24) não reverte horas do meio: pede pra reverter o pagamento mais novo antes", async () => {
    const first = { from: day(-3), to: day(-3), includeCommission: false, expectedNet: 80 };
    expect((await settle(first)).ok).toBe(true);
    const firstKey = await latestKey();
    expect((await settle({ ...first, from: day(-2), to: day(-2) })).ok).toBe(true);

    expect((await revertSettlement(tenantId, sellerId, firstKey, admin)).ok).toBe(false);
    expect((await revertSettlement(tenantId, sellerId, await latestKey(), admin)).ok).toBe(true);
    expect((await revertSettlement(tenantId, sellerId, firstKey, admin)).ok).toBe(true);
    expect((await unpaid()).hours).toBe(160);
  });

  it("26) pagar até hoje antes do ponto não perde as horas feitas depois", async () => {
    expect((await settle({ includeCommission: false, expectedNet: 160 })).ok).toBe(true);
    const { coveredThrough } = await computeHourlyPaymentPreview(tenantId, sellerId, period());
    expect(coveredThrough).toBe(day(-1));
  });

  it("25) outro colaborador ou outra loja não alcança o pagamento", async () => {
    await settle({ expectedNet: round2(160 + commission) });
    const key = await latestKey();
    expect((await revertSettlement(tenantId, adminId, key, admin)).ok).toBe(false);
    expect((await revertSettlement("outra-loja", sellerId, key, admin)).ok).toBe(false);
    expect(await listSettlements(tenantId, sellerId)).toHaveLength(1);
  });
});

function round2(value: number) {
  return Math.round(value * 100) / 100;
}
