/**
 * Expositor que entrega mais do que deve e recebe a comissão depois: saldo a
 * favor, próxima venda, pagamento e desfazer. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createResellerSale, getResellerAdminOverview } from "@/modules/reseller-portal/pdv-service";
import { createDisplayCashEntry, getDisplayCashOverview } from "./display-cash-service";
import {
  getDisplayBalance, getDisplayIndicators, getDisplaysOverview, getResellerFinancialPosition, getPendingPdvSales, payDisplayCommission, receiveFromDisplay, settleDisplay,
} from "./display-service";
import { getDisplayHistory, undoDisplayActivity } from "./display-undo";

const SUBDOMAIN = "qa-display-commission-test";
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let resellerId: string;
let displayId: string;
let code = 0;
const products: Record<string, string> = {};

const owed = async () => (await getDisplayBalance(tenantId, displayId, await getPendingPdvSales(tenantId, displayId))).balance;
const portal = async () => (await getResellerAdminOverview(tenantId, resellerId)).pending;
const cash = async () => (await getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()))).balance;
const receivable = async () =>
  (await getDisplayIndicators(tenantId, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000))).receivable;
async function sell(product: string, paymentMethod: "CASH" | "PIX" | "DEBIT" | "CREDIT") {
  const result = await createResellerSale(tenantId, resellerId, {
    displayId, paymentMethod, clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
    items: [{ productId: products[product], quantity: 1 }],
  });
  expect(result.ok).toBe(true);
}
async function undoLast() {
  const target = (await getDisplayHistory(tenantId, displayId)).find((h) => h.undo)?.undo;
  expect(target).toBeDefined();
  const result = await undoDisplayActivity(actor, displayId, target!);
  expect(result).toMatchObject({ ok: true });
}
const receive = (amount: number, confirmedBalance?: number) =>
  receiveFromDisplay(actor, displayId, { amount, paymentMethod: "CASH", confirmedBalance });
const pay = (amount: number, paymentMethod: "CASH" | "PIX" = "CASH") => payDisplayCommission(actor, displayId, { amount, paymentMethod });

/** As vendas do Robson: Pix 35, dinheiro 55, cartão 145; parte da loja 188, dele 47. */
async function robson() {
  await sell("pix", "PIX");
  await sell("dinheiro", "CASH");
  await sell("debito", "DEBIT");
  await sell("credito", "CREDIT");
}

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Comissão", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({ data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" } });
  actor = { id: admin.id, name: admin.name, tenantId };
  for (const [name, salePrice] of [["pix", 35], ["dinheiro", 55], ["debito", 45], ["credito", 100], ["novo", 50]] as const) {
    products[name] = (await prisma.product.create({ data: { tenantId, name, salePrice, costPrice: 5 } })).id;
  }
});
beforeEach(async () => {
  code += 1;
  await prisma.displayCashEntry.deleteMany({ where: { tenantId } });
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: `Ponto ${code}`, status: "ACTIVE" } })).id;
  displayId = (await prisma.display.create({ data: { tenantId, code: `EXP-${code}`, resellerId, status: "INSTALLED" } })).id;
  const items = [["pix", 35, 28], ["dinheiro", 55, 45], ["debito", 45, 35], ["credito", 100, 80], ["novo", 50, 40]] as const;
  await prisma.displayItem.createMany({
    data: items.map(([name, unitPrice, transferPrice]) => ({ tenantId, displayId, productId: products[name], quantity: 5, unitPrice, transferPrice })),
  });
});
afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("recebimento maior que a dívida", () => {
  it("caso do Robson: entrega 55 devendo 43, e a loja paga 12 no dia do acerto", async () => {
    await robson();
    expect(await owed()).toBe(43);
    // O limite usa os mesmos 43, mais a mercadoria que está com ele.
    const position = await getResellerFinancialPosition(tenantId, resellerId);
    expect(position).toMatchObject({ owed: 43, alreadyWithStore: 145 });
    expect(position.exposure).toBeCloseTo(position.consigned + 43, 2);
    // O portal mostra a ele o mesmo valor da ficha na loja.
    expect(await portal()).toMatchObject({ unsettledTransfer: 188, card: 145, total: 43, credit: 0 });
    expect(await receive(55, 43)).toMatchObject({ ok: true, data: { remaining: -12 } });
    expect([await owed(), await cash()]).toEqual([-12, 55]);
    expect(await portal()).toMatchObject({ card: 0, total: 0, credit: 12 });

    expect((await pay(11)).ok).toBe(false);
    const paid = await Promise.all([pay(12), pay(12)]);
    expect(paid.filter((r) => r.ok)).toHaveLength(1);
    expect([await owed(), await cash()]).toEqual([0, 43]);

    // Desfaz do mais novo para o mais antigo, até voltar ao começo.
    await undoLast();
    expect([await owed(), await cash()]).toEqual([-12, 55]);
    await undoLast();
    expect([await owed(), await cash()]).toEqual([43, 0]);
    await undoLast();
    expect(await owed()).toBe(43);
    expect(await prisma.displaySettlement.count({ where: { displayId } })).toBe(0);
  }, 90_000);

  it("clique repetido não registra duas vezes, e sem confirmar é recusado", async () => {
    await robson();
    expect((await receive(55)).ok).toBe(false);
    const results = await Promise.all([receive(55, 43), receive(55, 43)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await owed(), await cash()]).toEqual([-12, 55]);
  }, 60_000);

  it("venda nova antes do acerto abate do que a loja deve", async () => {
    await robson();
    await receive(55, 43);
    const before = await receivable();
    await sell("novo", "CASH");
    expect(await owed()).toBe(28); // 40 − 12
    expect(await portal()).toMatchObject({ paidAhead: 12, total: 28, credit: 0 });
    expect((await receivable()) - before).toBeCloseTo(28, 2);
    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.pendingAmount + totals.unsettledPdvTransfer).toBeCloseTo(await receivable(), 2);
    await settleDisplay(actor, displayId, { counts: [] });
    expect(await owed()).toBe(28);
    await undoLast();
    expect(await owed()).toBe(28);
    expect(await receive(28, 28)).toMatchObject({ ok: true, data: { remaining: 0 } });
    expect([await owed(), await cash()]).toEqual([0, 83]);
    await undoLast();
    await undoLast();
    expect(await owed()).toBe(28);
  }, 90_000);

  it("cartão que passa da parte da loja continua devido a ele depois do acerto", async () => {
    await sell("credito", "CREDIT");
    await sell("debito", "DEBIT");
    expect(await owed()).toBe(-30);
    expect(await portal()).toMatchObject({ total: 0, credit: 30 });
    await settleDisplay(actor, displayId, { counts: [] });
    expect(await owed()).toBe(-30);
    // Sem dinheiro no caixa não paga em espécie; por Pix paga.
    expect((await pay(30)).ok).toBe(false);
    expect(await owed()).toBe(-30);
    expect((await pay(30, "PIX")).ok).toBe(true);
    expect([await owed(), await cash()]).toEqual([0, 0]);
    await undoLast();
    await undoLast();
    expect(await owed()).toBe(-30);
  }, 60_000);

  it("não desfaz o recebimento se o dinheiro já saiu do caixa, nem paga outra empresa", async () => {
    await robson();
    await receive(55, 43);
    const other = await payDisplayCommission({ ...actor, tenantId: "outra" }, displayId, { amount: 12, paymentMethod: "CASH" });
    expect(other.ok).toBe(false);
    await createDisplayCashEntry(actor, { type: "OUT", amount: 50, description: "Retirada QA" });
    expect((await pay(12)).ok).toBe(false);
    expect([await owed(), await cash()]).toEqual([-12, 5]);
  }, 60_000);
});
