/**
 * Operação Blindagem, etapa 4: falta no envio, conferência da mochila,
 * patrimônio, contestações e encerramento. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createMobileReseller, getBackpack, getMobileLimit, updateMobileReseller } from "@/modules/br-mobile/mobile-service";
import { getOpenBalance, requestMobileRestock, sellFromBackpack } from "@/modules/br-mobile/mobile-sales-service";
import { cancelShipment, listShipments, reportShipmentProblem, resolveMissing, sendShipment } from "@/modules/br-mobile/shipment-service";
import { listStockChecks, saveStockCheck } from "@/modules/br-mobile/stock-check-service";
import { settleMobile } from "@/modules/br-mobile/settlement-service";
import { getResellerFinancialPosition, loadDisplay, returnFromDisplay } from "@/modules/displays/display-service";
import { createResellerSale, getResellerAdminOverview } from "@/modules/reseller-portal/pdv-service";
import { displayAccountError, getExitPendencies, statusChangeError } from "./partner-exit";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { getMobileResults } from "@/modules/br-mobile/results-service";
import { setMachineRates } from "./machine-rates";
import { NO_RATES } from "./profitability";
import { getPatrimony } from "./patrimony";
import { closeDispute, listDisputes, openDispute } from "./sale-dispute";

const SUBDOMAIN = "qa-blindagem-estoque";
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let moto: string;
let rep: string;
const displays: string[] = [];
const products: Record<string, string> = {};
let n = 0;
const PERSON = {
  name: "Motoboy Teste", document: "52998224725", phone: "11987654321", addressCity: "São Paulo", mobileCategory: "MOTOBOY",
  mobilePayments: ["PIX", "CASH", "DEBIT", "CREDIT"], creditLimit: 1000,
};
const setMoto = (status: string) => updateMobileReseller(tenantId, moto, { ...PERSON, status });

async function send(fone = 3, cabo = 2) {
  const result = await sendShipment(actor, moto, {
    clientRequestId: `estoque-${++n}`,
    items: [
      { productId: products.fone, quantity: fone, unitPrice: 45, transferPrice: 35 },
      { productId: products.cabo, quantity: cabo, unitPrice: 20, transferPrice: 15 },
    ],
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}
const count = (id: string, fone: number, cabo: number) =>
  reportShipmentProblem(tenantId, moto, id, "veio faltando", { [products.fone]: fone, [products.cabo]: cabo });
const stock = async (name = "fone") => (await prisma.product.findUniqueOrThrow({ where: { id: products[name] } })).stockQty;
const inBackpack = async (name = "fone") => (await getBackpack(tenantId, moto)).find((i) => i.name === name)?.quantity ?? 0;
const sell = async (paymentMethod = "CASH") => {
  const result = await sellFromBackpack(tenantId, moto, {
    clientRequestId: `estoque-${++n}`, paymentMethod, expectedTotal: 45, items: [{ productId: products.fone, quantity: 1 }],
  });
  if (!result.ok) throw new Error(result.error);
  return prisma.resellerSale.findUniqueOrThrow({ where: { id: result.data.id } });
};

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Estoque", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({ data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" } });
  actor = { id: admin.id, name: admin.name, tenantId };
  const category = await prisma.category.create({ data: { tenantId, name: "Acessórios", mobileCatalog: true } });
  for (const [name, salePrice, costPrice] of [["fone", 45, 14], ["cabo", 20, 5]] as const) {
    products[name] = (await prisma.product.create({ data: { tenantId, name, salePrice, costPrice, stockQty: 100, categoryId: category.id } })).id;
  }
  const created = await createMobileReseller(tenantId, { ...PERSON, status: "ACTIVE" });
  if (!created.ok) throw new Error(created.error);
  moto = created.data.id;
  rep = (await prisma.reseller.create({ data: { tenantId, name: "Representante QA", status: "ACTIVE", creditLimit: 1000 } })).id;
  for (const code of ["EXP-901", "EXP-902"]) {
    displays.push((await prisma.display.create({ data: { tenantId, code, resellerId: rep, status: "INSTALLED" } })).id);
  }
});
beforeEach(async () => {
  await prisma.mobileShipment.deleteMany({ where: { tenantId } });
  await prisma.stockCheck.deleteMany({ where: { tenantId } });
  await prisma.displayCashEntry.deleteMany({ where: { tenantId } });
  await prisma.resellerSale.deleteMany({ where: { tenantId } });
  await prisma.displaySettlement.deleteMany({ where: { tenantId } });
  await prisma.displayItem.deleteMany({ where: { tenantId } });
  await prisma.product.updateMany({ where: { tenantId }, data: { stockQty: 100 } });
  await prisma.reseller.updateMany({ where: { tenantId }, data: { status: "ACTIVE" } });
});
afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("falta no envio", () => {
  it("o que chegou entra na mochila; o que faltou segue rastreado e no limite até a loja resolver", async () => {
    const id = await send(3, 2);
    expect((await getMobileLimit(tenantId, moto)).used).toBe(135);
    expect(await count(id, 2, 0)).toEqual({ ok: true, data: { missing: 3 } });
    expect([await inBackpack("fone"), await inBackpack("cabo"), await stock("fone"), await stock("cabo")]).toEqual([2, 0, 97, 98]);
    expect(await getMobileLimit(tenantId, moto)).toMatchObject({ backpack: 70, inTransit: 65, used: 135 });
    expect((await cancelShipment(actor, id)).ok).toBe(false); // devolver tudo criaria mercadoria
    const results = await Promise.all([1, 2].map(() => resolveMissing(actor, id, { resolution: "STOCK", note: "estava no balcão" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await stock("fone"), await stock("cabo"), await inBackpack("fone")]).toEqual([98, 100, 2]);
    expect((await getMobileLimit(tenantId, moto)).used).toBe(70);
    expect((await listShipments(tenantId, moto))[0]).toMatchObject({ status: "RECEIVED", missing: 3, resolution: { kind: "STOCK", by: "Admin QA" } });
  }, 60_000);

  it("perda da loja não volta ao estoque nem vira dívida dele; contagem errada não grava nada", async () => {
    const id = await send(3, 2);
    expect((await count(id, 3, 2)).ok).toBe(false);
    expect((await count(id, 4, 2)).ok).toBe(false);
    expect((await reportShipmentProblem(tenantId, moto, id, "faltou", { [products.fone]: 1 })).ok).toBe(false);
    expect(await inBackpack()).toBe(0);
    const twice = await Promise.all([count(id, 2, 2), count(id, 2, 2)]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    expect((await resolveMissing({ ...actor, tenantId: "outra" }, id, { resolution: "LOSS", note: "sumiu no caminho" })).ok).toBe(false);
    expect((await resolveMissing(actor, id, { resolution: "LOSS", note: "sumiu no caminho" })).ok).toBe(true);
    expect([await stock(), await inBackpack(), (await getOpenBalance(tenantId, moto)).due]).toEqual([97, 2, 0]);
  }, 60_000);
});

describe("conferência da mochila", () => {
  it("registra a diferença a custo e venda, sem mexer em estoque nem na conta", async () => {
    const id = await send(3, 2);
    await count(id, 3, 1);
    const save = (fone: number, cabo: number, key?: string) =>
      saveStockCheck(actor, moto, { items: [{ productId: products.fone, found: fone }, { productId: products.cabo, found: cabo }] }, key);
    expect((await saveStockCheck(actor, moto, { items: [{ productId: products.fone, found: 3 }] })).ok).toBe(false);
    const twice = await Promise.all([save(1, 2, "chave-contagem"), save(1, 2, "chave-contagem")]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    const [check] = await listStockChecks(tenantId, moto);
    expect(check.differences).toMatchObject([
      { name: "cabo", expected: 1, found: 2, classification: "SURPLUS", cost: 5, retail: 20 },
      { name: "fone", expected: 3, found: 1, classification: "INVESTIGATING", cost: -28, retail: -90 },
    ]);
    expect([await inBackpack(), await stock(), (await getOpenBalance(tenantId, moto)).due]).toEqual([3, 97, 0]);
  }, 60_000);
});

describe("patrimônio", () => {
  it("motoboy: custo, trânsito, dívida e limite batem com a ficha", async () => {
    await count(await send(3, 2), 3, 1);
    await sell("CASH");
    const { rows, totals } = await getPatrimony(tenantId, "MOBILE");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ units: 3, cost: 33, retail: 110, transitUnits: 1, transitCost: 5, toReceive: 35, toPay: 0, limit: 1000, level: "OK" });
    expect(rows[0].used).toBe((await getMobileLimit(tenantId, moto)).used);
    expect(totals).toMatchObject({ cost: 33, transitCost: 5, toReceive: 35 });
  }, 60_000);

  it("expositor: o mesmo produto com repasse diferente em dois expositores conta certo", async () => {
    for (const [displayId, transferPrice] of [[displays[0], 35], [displays[1], 30]] as const) {
      const result = await loadDisplay(actor, displayId, { productId: products.fone, quantity: 2, unitPrice: 45, transferPrice });
      if (!result.ok) throw new Error(result.error);
    }
    const sale = await createResellerSale(tenantId, rep, { displayId: displays[0], clientRequestId: `estoque-${++n}`, paymentMethod: "PIX", items: [{ productId: products.fone, quantity: 1 }] });
    expect(sale.ok).toBe(true);
    const position = await getResellerFinancialPosition(tenantId, rep);
    expect([position.consigned, position.owed, position.exposure]).toEqual([95, 35, 130]);
    const { rows } = await getPatrimony(tenantId, "DISPLAY");
    expect(rows).toHaveLength(1); // motoboy não aparece aqui
    expect(rows[0]).toMatchObject({ units: 3, cost: 42, retail: 135, toReceive: 35, used: 130, available: 870 });
  }, 60_000);
});

describe("resultado e portal", () => {
  it("taxa sai só da parte da Eficaz BR; sem taxa cadastrada, avisa", async () => {
    await count(await send(3, 2), 3, 1);
    await resolveMissing(actor, (await listShipments(tenantId, moto))[0].id, { resolution: "LOSS", note: "sumiu no caminho" });
    await sell("CREDIT");
    const month = monthRange(currentMonthStartISO());
    await setMachineRates(tenantId, NO_RATES);
    expect(await getMobileResults(tenantId, month)).toMatchObject({ gain: 10, profit: 21, lostCost: 5, fees: { fee: 0, missing: ["crédito"] }, finalProfit: 16 });
    await setMachineRates(tenantId, { pix: 0, debit: 2, credit: 3 });
    expect(await getMobileResults(tenantId, month)).toMatchObject({ gain: 10, profit: 21, fees: { fee: 1.35, missing: [] }, finalProfit: 14.65 });
    expect((await getOpenBalance(tenantId, moto)).due).toBe(-10);
  }, 60_000);

  it("portal do expositor: em mãos − ganho = o que ele repassa; o cartão já caiu na Eficaz BR", async () => {
    await loadDisplay(actor, displays[0], { productId: products.fone, quantity: 4, unitPrice: 45, transferPrice: 35 });
    for (const paymentMethod of ["PIX", "CASH", "CREDIT"]) {
      const sale = await createResellerSale(tenantId, rep, { displayId: displays[0], clientRequestId: `estoque-${++n}`, paymentMethod, items: [{ productId: products.fone, quantity: 1 }] });
      expect(sale.ok).toBe(true);
    }
    const { account, pending } = await getResellerAdminOverview(tenantId, rep);
    expect(account).toMatchObject({ totalSold: 135, commission: 30, receivedByStore: 45, heldByPartner: 90, balance: 60 });
    expect([pending.total, (await getResellerFinancialPosition(tenantId, rep)).owed]).toEqual([60, 60]);
  }, 60_000);
});

describe("estornos e contestações", () => {
  it("só registram: venda, estoque, comissão e conta ficam iguais; a soma não passa da venda", async () => {
    await count(await send(3, 2), 3, 1);
    const sale = await sell("CREDIT");
    const before = [await inBackpack(), await stock(), (await getOpenBalance(tenantId, moto)).due];
    const open = (amount: number, key?: string) => openDispute(actor, moto, { number: sale.number, type: "CHARGEBACK", amount, reason: "cliente contestou" }, key);
    const twice = await Promise.all([open(30, "chave-contestacao"), open(30, "chave-contestacao")]);
    expect(twice.filter((r) => r.ok)).toHaveLength(1);
    expect((await open(20)).ok).toBe(false);
    expect((await openDispute(actor, rep, { number: sale.number, type: "REFUND", amount: 1, reason: "não é dele" })).ok).toBe(false);
    expect([await inBackpack(), await stock(), (await getOpenBalance(tenantId, moto)).due]).toEqual(before);
    expect((await prisma.resellerSale.findUniqueOrThrow({ where: { id: sale.id } })).status).toBe("COMPLETED");
    const [row] = await listDisputes(tenantId, moto);
    expect((await closeDispute({ ...actor, tenantId: "outra" }, row.id, "loja assumiu")).ok).toBe(false);
    expect((await closeDispute(actor, row.id, "loja assumiu")).ok).toBe(true);
    expect((await closeDispute(actor, row.id, "de novo não")).ok).toBe(false);
  }, 60_000);
});

describe("suspender e encerrar", () => {
  it("motoboy suspenso não recebe nem pede, mas vende o que tem; só encerra com tudo zerado", async () => {
    await count(await send(1, 1), 1, 0);
    expect((await setMoto("INACTIVE")).ok).toBe(false);
    expect((await setMoto("CLOSING")).ok).toBe(true);
    await expect(send()).rejects.toThrow();
    expect((await requestMobileRestock(tenantId, moto, { items: [{ productId: products.fone, quantity: 1 }] })).ok).toBe(false);
    await sell("CASH");
    expect(await getExitPendencies(tenantId, moto)).toEqual(["1 venda sem acerto", expect.stringContaining("ele deve"), "1 envio sem conclusão"]);
    const [shipment] = await listShipments(tenantId, moto);
    await resolveMissing(actor, shipment.id, { resolution: "STOCK", note: "estava no balcão" });
    expect((await settleMobile(actor, moto, { expectedDue: 35, amount: 35, paymentMethod: "CASH" })).ok).toBe(true);
    expect(await getExitPendencies(tenantId, moto)).toEqual([]);
    expect((await setMoto("INACTIVE")).ok).toBe(true);
  }, 60_000);

  it("expositor com conta aberta não encerra nem troca de dono; suspenso não recebe carga e pode devolver", async () => {
    const load = () => loadDisplay(actor, displays[0], { productId: products.fone, quantity: 2, unitPrice: 45, transferPrice: 35 });
    expect((await load()).ok).toBe(true);
    await prisma.reseller.update({ where: { id: rep }, data: { status: "SUSPENDED" } });
    expect((await load()).ok).toBe(false);
    expect((await createResellerSale(tenantId, rep, { displayId: displays[0], clientRequestId: `estoque-${++n}`, paymentMethod: "CASH", items: [{ productId: products.fone, quantity: 1 }] })).ok).toBe(true);
    expect((await returnFromDisplay(actor, displays[0], { productId: products.fone, quantity: 1 })).ok).toBe(true);
    expect(await displayAccountError(tenantId, displays[0])).toContain("1 venda sem acerto");
    expect(await displayAccountError(tenantId, displays[1])).toBeNull();
    expect(await statusChangeError(tenantId, rep, "SUSPENDED", "INACTIVE")).toContain("2 expositores ainda no ponto");
    expect(await statusChangeError(tenantId, rep, "SUSPENDED", "CLOSING")).toBeNull();
  }, 60_000);
});
