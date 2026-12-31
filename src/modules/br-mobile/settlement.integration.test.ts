/**
 * BR Mobile, Etapa 3: conferência da maquininha, perdas, acerto, Caixa dos
 * Motoboys e resultado. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createDisplayCashEntry, getDisplayCashOverview } from "@/modules/displays/display-cash-service";
import { receiveSettlement } from "@/modules/displays/display-service";
import { cancelResellerSale } from "@/modules/reseller-portal/pdv-service";
import { createMobileReseller, getBackpack, getMobileLimit } from "./mobile-service";
import { getOpenBalance, sellFromBackpack } from "./mobile-sales-service";
import { getMachineTotals, getMobileFilterOptions, getMobileResults } from "./results-service";
import { confirmMachineSales, listMobileSettlements, listUncheckedSales, markMachineMissing, registerMobileLoss, settleMobile } from "./settlement-service";

const SUBDOMAIN = "qa-br-mobile-acerto";
const month = monthRange(currentMonthStartISO());
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let a: string;
let b: string;
let cable: string;
let n = 0;

// Preço 20, repasse 9 (ganho 11), custo 4.
async function sell(paymentMethod: string, quantity = 1, resellerId = a) {
  const result = await sellFromBackpack(tenantId, resellerId, {
    clientRequestId: `acerto-venda-${++n}`, paymentMethod, expectedTotal: 20 * quantity, items: [{ productId: cable, quantity }],
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}
const settle = (expectedDue: number, amount: number, paymentMethod = "CASH", id = a) => settleMobile(actor, id, { expectedDue, amount, paymentMethod });
const lose = (chargeReseller: boolean, quantity = 1, id = a) =>
  registerMobileLoss(actor, id, { productId: cable, type: "DAMAGED", quantity, chargeReseller, reason: "caiu na rua" });
const due = async (id = a) => (await getOpenBalance(tenantId, id)).due;
const box = (channel: "MOBILE" | "DISPLAY" = "MOBILE") => getDisplayCashOverview(tenantId, month, { channel });
const units = async (id = a) => (await getBackpack(tenantId, id)).reduce((acc, i) => acc + i.quantity, 0);

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Acerto", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };
  cable = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 20, costPrice: 4 } })).id;
  const person = (document: string, name: string, addressCity: string) => ({
    name, document, phone: "11987654321", addressCity, mobileCategory: "MOTOBOY", status: "ACTIVE", creditLimit: 500,
    mobilePayments: ["PIX", "CASH", "DEBIT", "CREDIT"],
  });
  const first = await createMobileReseller(tenantId, person("52998224725", "Motoboy A", "São Paulo"));
  const second = await createMobileReseller(tenantId, person("11144477735", "Motoboy B", "Osasco"));
  if (!first.ok || !second.ok) throw new Error("cadastro falhou");
  a = first.data.id;
  b = second.data.id;
});
beforeEach(async () => {
  await prisma.displayCashEntry.deleteMany({ where: { tenantId } });
  await prisma.resellerSale.deleteMany({ where: { tenantId } });
  await prisma.displayOccurrence.deleteMany({ where: { tenantId } });
  await prisma.displaySettlement.deleteMany({ where: { tenantId } });
  await prisma.displayItem.deleteMany({ where: { tenantId } });
  for (const { id } of await prisma.display.findMany({ where: { tenantId }, select: { id: true } })) {
    await prisma.displayItem.create({ data: { tenantId, displayId: id, productId: cable, quantity: 10, unitPrice: 20, transferPrice: 9 } });
  }
});
afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("maquininha", () => {
  it("só faz o acerto depois de conferir o Pix e o cartão", async () => {
    const pix = await sell("PIX");
    await sell("CASH", 2);
    expect(await due()).toBe(7); // 40 em dinheiro − 33 de ganho
    expect((await settle(7, 7)).ok).toBe(false);
    expect((await listUncheckedSales(tenantId, a)).map((s) => s.id)).toEqual([pix]);
    expect((await confirmMachineSales(actor, b, [pix])).ok).toBe(false);
    expect(await confirmMachineSales(actor, a, [pix])).toEqual({ ok: true, data: { count: 1 } });
    expect((await confirmMachineSales(actor, a, [pix])).ok).toBe(false);
    expect(await getMachineTotals(tenantId, month)).toEqual({ checked: 20, unchecked: 0 });
    expect((await settle(7, 7)).ok).toBe(true);
  });
  it("o que não caiu vira dinheiro que ele entrega, uma vez só", async () => {
    const card = await sell("CREDIT");
    expect(await due()).toBe(-11);
    const results = await Promise.all([markMachineMissing(actor, a, card, "não está no extrato"), confirmMachineSales(actor, a, [card])]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    await prisma.resellerSale.update({ where: { id: card }, data: { paymentMethod: "CREDIT", machineCheckedAt: null, machineMissing: false } });
    expect(await markMachineMissing(actor, a, card, "não está no extrato")).toMatchObject({ ok: true, data: { total: 20 } });
    expect(await due()).toBe(9);
  });
});

describe("acerto", () => {
  it("recebe, liga as vendas, zera a conta e entra só no Caixa dos Motoboys", async () => {
    const sale = await sell("CASH", 3); // 60 − 33
    expect((await settle(27, 27)).ok).toBe(true);
    expect(await due()).toBe(0);
    expect((await prisma.resellerSale.findUniqueOrThrow({ where: { id: sale } })).settlementId).not.toBeNull();
    expect((await cancelResellerSale(tenantId, a, sale, "")).ok).toBe(false);
    expect((await box()).balance).toBe(27);
    expect((await box("DISPLAY")).entries).toEqual([]);
    expect(await getMobileLimit(tenantId, a)).toMatchObject({ used: 63 }); // 7 un. na mochila
  });
  it("dois acertos juntos gravam um só", async () => {
    await sell("CASH");
    const results = await Promise.all([settle(9, 9), settle(9, 9)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await box()).entries).toHaveLength(1);
  });
  it("venda ou cancelamento no mesmo instante nunca se perde na conta", async () => {
    const first = await sell("CASH");
    const [done] = await Promise.all([settle(9, 9), sell("CASH")]);
    expect(await due()).toBe(done.ok ? 9 : 18);
    if (!done.ok) expect((await settle(18, 18)).ok).toBe(true);
    else expect((await settle(9, 9)).ok).toBe(true);
    const next = await sell("CASH");
    const [again, canceled] = await Promise.all([settle(9, 9), cancelResellerSale(tenantId, a, next, "")]);
    expect(Number(again.ok) + Number(canceled.ok)).toBe(1);
    expect(await due()).toBe(0);
    expect(first).toBeTruthy();
  });
  it("parcial passa a diferença para o próximo acerto, sem contar duas vezes", async () => {
    await sell("CASH", 3);
    expect(await settle(27, 20)).toMatchObject({ ok: true, data: { rest: 7 } });
    expect(await due()).toBe(7);
    await sell("CASH");
    expect(await due()).toBe(16);
    expect((await settle(16, 10)).ok).toBe(true);
    expect(await due()).toBe(6);
    expect((await settle(6, 6)).ok).toBe(true);
    expect(await due()).toBe(0);
    expect((await box()).balance).toBe(36); // 27 + 9
    expect((await listMobileSettlements(tenantId, a)).map((s) => s.rest)).toEqual([0, 6, 7]);
  });
  it("quando a loja paga, sai do caixa; em dinheiro só até o que tem nele", async () => {
    await confirmMachineSales(actor, a, [await sell("PIX", 2)]);
    expect(await due()).toBe(-22);
    expect((await settle(-22, 22)).ok).toBe(false);
    expect((await createDisplayCashEntry(actor, { type: "IN", amount: 50, description: "caixa errado" }, "DISPLAY")).ok).toBe(true);
    expect((await settle(-22, 22)).ok).toBe(false); // dinheiro dos expositores não conta
    expect((await createDisplayCashEntry(actor, { type: "IN", amount: 12, description: "troco" }, "MOBILE")).ok).toBe(true);
    expect((await settle(-22, 12)).ok).toBe(true);
    expect(await due()).toBe(-10);
    expect((await settle(-10, 10, "PIX")).ok).toBe(true);
    expect(await due()).toBe(0);
    expect(await box()).toMatchObject({ balance: 0, monthOtherOut: 10 });
    expect((await box("DISPLAY")).balance).toBe(50);
  });
  it("recusa valor maior, conta velha, conta vazia e motoboy de outra empresa", async () => {
    expect((await settle(0, 0)).ok).toBe(false);
    await sell("CASH");
    expect((await settle(9, 10)).ok).toBe(false);
    expect((await settle(8, 8)).ok).toBe(false);
    expect((await settle(9, 0)).ok).toBe(false);
    expect((await settleMobile({ ...actor, tenantId: "outra" }, a, { expectedDue: 9, amount: 9, paymentMethod: "CASH" })).ok).toBe(false);
    expect([await due(), (await box()).entries.length]).toEqual([9, 0]);
  });
  it("não mexe na conta do outro motoboy, e Expositores não recebe acerto de motoboy", async () => {
    await sell("CASH");
    await sell("CASH", 2, b);
    expect((await settle(9, 5)).ok).toBe(true);
    expect([await due(), await due(b)]).toEqual([4, 18]);
    expect(await listMobileSettlements(tenantId, b)).toEqual([]);
    const [s] = await listMobileSettlements(tenantId, a);
    expect((await receiveSettlement(actor, s.id, "CASH")).ok).toBe(false);
    expect((await box("DISPLAY")).entries).toEqual([]);
  });
});

describe("perdas", () => {
  it("cobrada entra na conta uma vez; por conta da loja não entra", async () => {
    expect((await lose(true, 2)).ok).toBe(true);
    expect((await lose(false)).ok).toBe(true);
    expect([await units(), await due()]).toEqual([7, 18]);
    expect((await settle(18, 18)).ok).toBe(true);
    expect(await due()).toBe(0);
    expect((await listMobileSettlements(tenantId, a))[0]).toMatchObject({ losses: 18, paid: 18 });
  });
  it("não perde mais do que tem, nem com dois registros juntos", async () => {
    expect((await lose(false, 11)).ok).toBe(false);
    const results = await Promise.all([lose(false, 6), lose(false, 6)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await units(), await units(b)]).toEqual([4, 10]);
  });
});

describe("resultado", () => {
  it("soma custo e lucro, tira cancelada e respeita os filtros", async () => {
    await Promise.all([sell("CASH", 2), sell("PIX", 1, b)]);
    expect((await cancelResellerSale(tenantId, a, await sell("CASH", 5), "")).ok).toBe(true);
    await lose(true);
    const all = await getMobileResults(tenantId, month);
    expect(all).toMatchObject({ sales: 2, units: 3, revenue: 60, gain: 33, cost: 12, profit: 15, lostCost: 4, lossesCharged: 9, finalProfit: 20 });
    expect(all.resellers.map((r) => [r.name, r.revenue])).toEqual([["Motoboy A", 40], ["Motoboy B", 20]]);
    const [city, person, product, stranger, options] = await Promise.all([
      getMobileResults(tenantId, month, { city: "Osasco" }),
      getMobileResults(tenantId, month, { resellerId: a }),
      getMobileResults(tenantId, month, { productId: "outro" }),
      getMobileResults("outra-empresa", month),
      getMobileFilterOptions(tenantId),
    ]);
    expect(city).toMatchObject({ revenue: 20, lostCost: 0 });
    expect(person).toMatchObject({ revenue: 40 });
    expect(product).toMatchObject({ revenue: 0 });
    expect(stranger).toMatchObject({ revenue: 0, resellers: [] });
    expect(options).toMatchObject({ cities: ["Osasco", "São Paulo"], products: [{ id: cable }] });
  });
});
