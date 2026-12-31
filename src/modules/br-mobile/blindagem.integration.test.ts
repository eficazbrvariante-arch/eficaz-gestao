/**
 * Operação Blindagem, motoboys: regra do dinheiro (Pix, débito e crédito na
 * Eficaz BR), desfazer acerto, número do pagamento e envio repetido.
 * Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createDisplayCashEntry, getDisplayCashOverview } from "@/modules/displays/display-cash-service";
import { returnFromDisplay } from "@/modules/displays/display-service";
import { cancelResellerSale } from "@/modules/reseller-portal/pdv-service";
import { createMobileReseller, getBackpack } from "./mobile-service";
import { getOpenBalance, sellFromBackpack } from "./mobile-sales-service";
import {
  confirmMachineSales, listMissingSales, listMobileSettlements, listUncheckedSales, markMachineMissing, registerMobileLoss,
  restoreMachinePayment, settleMobile, undoMobileSettlement,
} from "./settlement-service";

const SUBDOMAIN = "qa-blindagem-mobile";
const month = monthRange(currentMonthStartISO());
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let a: string;
let b: string;
let displayId: string;
let n = 0;
const products: Record<string, string> = {};
// O caso do dono: vendido 235, comissão 47, parte da Eficaz BR 188.
const PRICES = { fone: [35, 28], caixa: [55, 45], cabo: [45, 35], balanca: [100, 80] } as const;
type Product = keyof typeof PRICES;

async function sell(product: Product, paymentMethod: string, resellerId = a) {
  const result = await sellFromBackpack(tenantId, resellerId, {
    clientRequestId: `blindagem-${++n}`, paymentMethod, expectedTotal: PRICES[product][0], items: [{ productId: products[product], quantity: 1 }],
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}
const due = async (id = a) => (await getOpenBalance(tenantId, id)).due;
const cash = async () => (await getDisplayCashOverview(tenantId, month, { channel: "MOBILE" })).balance;
const settle = (expectedDue: number, amount: number, paymentMethod = "CASH") => settleMobile(actor, a, { expectedDue, amount, paymentMethod });
const last = async () => (await listMobileSettlements(tenantId, a)).find((s) => s.canUndo)!.id;
const undo = (id: string, reason = "valor digitado errado") => undoMobileSettlement(actor, a, id, reason);

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Blindagem", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({ data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" } });
  actor = { id: admin.id, name: admin.name, tenantId };
  for (const [name, [salePrice]] of Object.entries(PRICES)) {
    products[name] = (await prisma.product.create({ data: { tenantId, name, salePrice, costPrice: 14, stockQty: 50 } })).id;
  }
  const person = (document: string, name: string) => ({
    name, document, phone: "11987654321", addressCity: "São Paulo", mobileCategory: "MOTOBOY", status: "ACTIVE", creditLimit: 5000,
    mobilePayments: ["PIX", "CASH", "DEBIT", "CREDIT"],
  });
  const first = await createMobileReseller(tenantId, person("52998224725", "Motoboy A"));
  const second = await createMobileReseller(tenantId, person("11144477735", "Motoboy B"));
  if (!first.ok || !second.ok) throw new Error("cadastro falhou");
  [a, b] = [first.data.id, second.data.id];
  displayId = (await prisma.display.findFirstOrThrow({ where: { tenantId, resellerId: a } })).id;
});
beforeEach(async () => {
  for (const table of ["displayCashEntry", "partnerAdjustment", "resellerSale", "displayOccurrence", "displaySettlement", "displayItem"] as const) {
    await (prisma[table] as unknown as { deleteMany: (args: object) => Promise<unknown> }).deleteMany({ where: { tenantId } });
  }
  const displays = await prisma.display.findMany({ where: { tenantId }, select: { id: true } });
  await prisma.displayItem.createMany({
    data: displays.flatMap((d) =>
      Object.entries(PRICES).map(([name, [unitPrice, transferPrice]]) => ({ tenantId, displayId: d.id, productId: products[name], quantity: 10, unitPrice, transferPrice }))
    ),
  });
});
afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("regra do dinheiro", () => {
  it("Pix, débito e crédito caem na Eficaz BR; só o dinheiro fica com ele: deve 8", async () => {
    await sell("fone", "PIX");
    await sell("caixa", "CASH");
    await sell("cabo", "DEBIT");
    await sell("balanca", "CREDIT");
    expect(await getOpenBalance(tenantId, a)).toMatchObject({ cash: 55, machine: 180, gain: 47, due: 8 });
  }, 60_000);
});

describe("desfazer acerto", () => {
  it("volta a conta e o caixa, guarda o original e não aceita desfazer duas vezes", async () => {
    await sell("caixa", "CASH"); // deve 45
    const pix = await sell("fone", "PIX"); // loja deve 7
    await confirmMachineSales(actor, a, [pix]);
    expect((await settle(38, 38)).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([0, 38]);
    const id = await last();
    const units = (await getBackpack(tenantId, a)).reduce((acc, i) => acc + i.quantity, 0);
    expect((await undo(id, "x")).ok).toBe(false); // sem motivo de verdade
    const results = await Promise.all([undo(id), undo(id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await due(), await cash()]).toEqual([38, 0]);
    expect((await getBackpack(tenantId, a)).reduce((acc, i) => acc + i.quantity, 0)).toBe(units);
    const original = await prisma.displaySettlement.findUniqueOrThrow({ where: { id } });
    expect([Number(original.netAmount), Number(original.paidAmount), original.undoReason]).toEqual([38, 38, "valor digitado errado"]);
    expect(await prisma.displayCashEntry.count({ where: { settlementId: id } })).toBe(2);
    expect(await listUncheckedSales(tenantId, a)).toEqual([]); // a conferência da maquininha continua valendo
    expect((await settle(38, 38)).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([0, 38]);
  }, 60_000);

  it("só do mais novo para o mais antigo, e a sobra volta certa", async () => {
    await sell("caixa", "CASH");
    expect((await settle(45, 40)).ok).toBe(true); // ficou devendo 5
    const older = await last();
    await sell("caixa", "CASH");
    expect((await settle(50, 50)).ok).toBe(true);
    expect((await undo(older)).ok).toBe(false);
    expect((await undo(await last())).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([50, 40]);
    expect((await undo(older)).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([90, 0]);
  }, 60_000);

  it("comissão paga volta para o caixa; dinheiro já retirado impede desfazer; outra empresa não desfaz", async () => {
    await createDisplayCashEntry(actor, { type: "IN", amount: 20, description: "troco" }, "MOBILE");
    await confirmMachineSales(actor, a, [await sell("balanca", "CREDIT")]);
    expect((await settle(-20, 20)).ok).toBe(true);
    expect((await undoMobileSettlement({ ...actor, tenantId: "outra" }, a, await last(), "tentativa")).ok).toBe(false);
    expect((await undoMobileSettlement(actor, b, await last(), "tentativa")).ok).toBe(false);
    expect((await undo(await last())).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([-20, 20]);
    await sell("caixa", "CASH");
    await sell("caixa", "CASH");
    expect((await settle(70, 70)).ok).toBe(true);
    await createDisplayCashEntry(actor, { type: "OUT", amount: 60, description: "levei ao banco" }, "MOBILE");
    expect((await undo(await last())).ok).toBe(false);
    expect([await due(), await cash()]).toEqual([0, 30]);
  }, 60_000);
});

describe("Pix e cartão", () => {
  it("o mesmo número não quita duas vendas, nem ao mesmo tempo", async () => {
    const first = await sell("fone", "PIX");
    const second = await sell("fone", "PIX", b);
    const results = await Promise.all([confirmMachineSales(actor, a, [first], "nsu 12345"), confirmMachineSales(actor, b, [second], "NSU12345")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await confirmMachineSales(actor, a, [first, second], "NSU999")).ok).toBe(false);
  }, 60_000);

  it("não caiu: guarda a forma original e o motivo; se aparecer antes do acerto, volta", async () => {
    const card = await sell("balanca", "CREDIT");
    expect((await markMachineMissing(actor, a, card, "")).ok).toBe(false);
    expect((await markMachineMissing(actor, a, card, "não está no extrato")).ok).toBe(true);
    expect(await due()).toBe(80);
    expect(await prisma.resellerSale.findUniqueOrThrow({ where: { id: card } })).toMatchObject({
      paymentMethod: "CASH", originalPaymentMethod: "CREDIT", paymentChangeReason: "não está no extrato", paymentChangedByName: "Admin QA",
    });
    expect((await restoreMachinePayment(actor, a, card, { reference: "", reason: "apareceu no extrato" })).ok).toBe(false);
    expect(await restoreMachinePayment(actor, a, card, { reference: "TID-77", reason: "apareceu no extrato" })).toMatchObject({ ok: true, data: { credited: false } });
    expect([await due(), (await listMissingSales(tenantId, a)).length]).toEqual([-20, 0]);
  }, 60_000);

  it("se aparecer depois do acerto, a loja devolve o valor uma vez só", async () => {
    const card = await sell("balanca", "CREDIT");
    await markMachineMissing(actor, a, card, "não está no extrato");
    expect((await settle(80, 80)).ok).toBe(true);
    const found = () => restoreMachinePayment(actor, a, card, { reference: "TID-88", reason: "caiu com atraso" });
    const results = await Promise.all([found(), found()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    // Ele entregou 80 e ficou com 20 dos 100; os 100 caíram depois: a loja devolve 100.
    expect(await due()).toBe(-100);
    expect((await settle(-100, 80)).ok).toBe(true);
    expect([await due(), await cash()]).toEqual([-20, 0]);
    expect((await undo(await last())).ok).toBe(true);
    expect(await due()).toBe(-100);
  }, 60_000);

  it("venda já conferida pela loja não é cancelada pelo motoboy", async () => {
    const pix = await sell("fone", "PIX");
    await confirmMachineSales(actor, a, [pix]);
    expect((await cancelResellerSale(tenantId, a, pix, "")).ok).toBe(false);
    const free = await sell("fone", "PIX");
    const results = await Promise.all([confirmMachineSales(actor, a, [free]), cancelResellerSale(tenantId, a, free, "")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  }, 60_000);
});

describe("envio repetido", () => {
  it("perda, devolução e lançamento de caixa com a mesma chave gravam uma vez", async () => {
    const lose = () => registerMobileLoss(actor, a, { productId: products.fone, type: "DAMAGED", quantity: 1, chargeReseller: true, reason: "caiu na rua" }, "chave-perda");
    const back = () => returnFromDisplay(actor, displayId, { productId: products.fone, quantity: 1 }, "chave-devolucao");
    const entry = () => createDisplayCashEntry(actor, { type: "IN", amount: 10, description: "troco" }, "MOBILE", "chave-caixa");
    for (const action of [lose, back, entry]) {
      const results = [...(await Promise.all([action(), action()])), await action()];
      expect(results.filter((r) => r.ok)).toHaveLength(1);
    }
    expect((await getBackpack(tenantId, a)).find((i) => i.name === "fone")!.quantity).toBe(8);
    expect([await due(), await cash()]).toEqual([28, 10]);
  }, 60_000);

  it("operação recusada libera a chave para tentar de novo", async () => {
    const take = (amount: number) => createDisplayCashEntry(actor, { type: "OUT", amount, description: "retirada" }, "MOBILE", "chave-retirada");
    expect((await take(10)).ok).toBe(false);
    await createDisplayCashEntry(actor, { type: "IN", amount: 10, description: "troco" }, "MOBILE");
    expect((await take(10)).ok).toBe(true);
  }, 60_000);
});
