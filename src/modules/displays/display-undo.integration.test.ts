/**
 * Desfazer no expositor: acerto, recebimento, carga e recolhimento voltam por
 * inteiro, uma vez só, e só do mais novo para o mais antigo. Banco `dev-local`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createResellerSale } from "@/modules/reseller-portal/pdv-service";
import { createDisplayCashEntry, getDisplayCashOverview } from "./display-cash-service";
import { getDisplayBalance, getPendingPdvSales, loadDisplay, receiveFromDisplay, receiveSettlement, returnFromDisplay, settleDisplay } from "./display-service";
import { getDisplayHistory, undoDisplayActivity } from "./display-undo";

const SUBDOMAIN = "qa-display-undo-test";
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let resellerId: string;
let productId: string;
let displayId: string;
let code = 0;

const owed = async () => (await getDisplayBalance(tenantId, displayId, await getPendingPdvSales(tenantId, displayId))).balance;
const cash = async () => (await getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()))).balance;
const stock = async () => (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQty;
const onDisplay = async () => (await prisma.displayItem.findFirstOrThrow({ where: { displayId } })).quantity;
const history = () => getDisplayHistory(tenantId, displayId);
async function sell(paymentMethod: "CASH" | "PIX" | "DEBIT" | "CREDIT", quantity = 1) {
  const result = await createResellerSale(tenantId, resellerId, {
    displayId, paymentMethod, clientRequestId: `req-${Math.random().toString(36).slice(2)}`, items: [{ productId, quantity }],
  });
  expect(result.ok).toBe(true);
}
/** O que a tela deixa desfazer agora, do mais novo para o mais antigo. */
const undoable = async (kind: string) => (await history()).flatMap((h) => (h.undo?.kind === kind ? [h.undo] : []));
const undo = (target: { kind: "SETTLEMENT" | "RECEIPT" | "MOVEMENT"; id: string }) => undoDisplayActivity(actor, displayId, target);
async function snapshot() {
  const [balance, box, store, units, sales, movements] = await Promise.all([
    owed(), cash(), stock(), onDisplay(),
    prisma.resellerSale.findMany({ where: { displayId }, select: { id: true, settlementId: true, status: true }, orderBy: { id: "asc" } }),
    prisma.displayMovement.findMany({ where: { displayId }, select: { id: true, settlementId: true }, orderBy: { id: "asc" } }),
  ]);
  return { balance, box, store, units, sales, movements };
}

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Desfazer", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({ data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" } });
  actor = { id: admin.id, name: admin.name, tenantId };
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: "Ponto QA", status: "ACTIVE" } })).id;
  productId = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 50, costPrice: 10 } })).id;
});
// Venda R$ 50,00 e repasse R$ 40,00, num expositor novo a cada teste.
beforeEach(async () => {
  code += 1;
  await prisma.displayCashEntry.deleteMany({ where: { tenantId } });
  await prisma.product.update({ where: { id: productId }, data: { stockQty: 20 } });
  displayId = (await prisma.display.create({ data: { tenantId, code: `EXP-${code}`, resellerId, status: "INSTALLED" } })).id;
  await prisma.displayItem.create({ data: { tenantId, displayId, productId, quantity: 10, unitPrice: 50, transferPrice: 40 } });
});
afterAll(async () => {
  await prisma.stockMovement.deleteMany({ where: { tenantId } });
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("desfazer acerto", () => {
  it("caso do Robson: acerto sem querer com venda no cartão volta exatamente como estava", async () => {
    await sell("CREDIT", 2);
    await sell("PIX");
    await sell("CASH", 2);
    const before = await snapshot();
    expect(before.balance).toBe(100); // 5 × 40 − 100 do cartão
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    const [target] = await undoable("SETTLEMENT");
    const results = await Promise.all([undo(target), undo(target)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await snapshot()).toEqual(before);
    expect(await prisma.settlementPayment.count({ where: { settlement: { displayId } } })).toBe(0);
    const log = (await history()).filter((h) => h.undone);
    expect(log).toHaveLength(1);
    expect(log[0].detail).toContain("Vendas nº");
    // E dá para acertar de novo, com o mesmo resultado.
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    expect(await owed()).toBe(100);
  }, 90_000);
  it("falta, perda e devolução voltam para o expositor, e a loja devolve o que recebeu", async () => {
    const before = await snapshot();
    const settled = await settleDisplay(actor, displayId, {
      counts: [{ productId, remaining: 4 }],
      occurrences: [
        { productId, type: "LOST", quantity: 1, chargeReseller: true, reason: "sumiu", responsible: "", photos: [] },
        { productId, type: "RETURNED", quantity: 3, chargeReseller: false, reason: "", responsible: "", photos: [] },
      ],
    });
    expect(settled.ok).toBe(true);
    expect([await onDisplay(), await stock()]).toEqual([4, 23]);
    expect((await undo((await undoable("SETTLEMENT"))[0])).ok).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(await prisma.displayOccurrence.count({ where: { displayId } })).toBe(0);
  });
  it("cartão que passou para o acerto antigo volta para ele; só o mais novo se desfaz", async () => {
    await sell("CASH", 2);
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    const first = (await undoable("SETTLEMENT"))[0];
    await sell("DEBIT", 4); // 200 no cartão, 160 dele: sobram 40 para o antigo
    const before = await snapshot();
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    expect((await undo(first)).ok).toBe(false);
    expect((await undoable("SETTLEMENT")).length).toBe(1);
    expect((await undo((await undoable("SETTLEMENT"))[0])).ok).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect((await undo(first)).ok).toBe(true);
    expect(await prisma.displaySettlement.count({ where: { displayId } })).toBe(0);
  });
});

describe("desfazer recebimento", () => {
  it("recebimento que quitou dois acertos volta inteiro, e sai do caixa", async () => {
    await sell("CASH");
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    await sell("CASH", 2);
    const before = await owed();
    expect((await receiveFromDisplay(actor, displayId, { amount: 100, paymentMethod: "CASH" })).ok).toBe(true);
    expect([await owed(), await cash()]).toEqual([20, 100]);
    const settlement = await prisma.displaySettlement.findFirstOrThrow({ where: { displayId }, orderBy: { createdAt: "desc" } });
    expect((await undo({ kind: "SETTLEMENT", id: settlement.id })).ok).toBe(false);
    const [target] = await undoable("RECEIPT");
    expect(target.confirm).toContain("100,00");
    const results = await Promise.all([undo(target), undo(target)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await owed(), await cash()]).toEqual([before, 0]);
    expect((await undo((await undoable("SETTLEMENT"))[0])).ok).toBe(true);
    expect(await owed()).toBe(before);
  });
  it("não deixa o caixa negativo se o dinheiro já saiu", async () => {
    await sell("CASH");
    expect((await receiveFromDisplay(actor, displayId, { amount: 40, paymentMethod: "CASH" })).ok).toBe(true);
    expect((await createDisplayCashEntry(actor, { type: "OUT", amount: 10, description: "banco" })).ok).toBe(true);
    expect((await undo((await undoable("RECEIPT"))[0])).ok).toBe(false);
    expect([await owed(), await cash()]).toEqual([0, 30]);
  });
  it("parcela recebida dentro do acerto também volta, da última para a primeira", async () => {
    await sell("PIX", 2);
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    const { id } = await prisma.displaySettlement.findFirstOrThrow({ where: { displayId } });
    expect((await receiveSettlement(actor, id, "PIX", { amount: 30 })).ok).toBe(true);
    const [first] = await undoable("RECEIPT");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await receiveSettlement(actor, id, "PIX", { amount: 50 })).ok).toBe(true);
    expect((await undo(first)).ok).toBe(false);
    expect((await undo((await undoable("RECEIPT"))[0])).ok).toBe(true);
    expect((await undo(first)).ok).toBe(true);
    expect(await owed()).toBe(80);
  });
});

describe("desfazer carga e recolhimento", () => {
  it("volta o estoque uma vez só, e recusa se já vendeu", async () => {
    expect((await loadDisplay(actor, displayId, { productId, quantity: 5, unitPrice: 50, transferPrice: 40 })).ok).toBe(true);
    const [load] = await undoable("MOVEMENT");
    const results = await Promise.all([undo(load), undo(load)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await onDisplay(), await stock()]).toEqual([10, 20]);
    expect((await returnFromDisplay(actor, displayId, { productId, quantity: 8 })).ok).toBe(true);
    expect((await undo((await undoable("MOVEMENT"))[0])).ok).toBe(true);
    expect([await onDisplay(), await stock()]).toEqual([10, 20]);
    expect((await loadDisplay(actor, displayId, { productId, quantity: 5, unitPrice: 50, transferPrice: 40 })).ok).toBe(true);
    await sell("CASH", 11);
    expect((await undo((await undoable("MOVEMENT"))[0])).ok).toBe(false);
    expect([await onDisplay(), await stock()]).toEqual([4, 15]);
  });
  it("não desfaz nada de outra empresa nem de outro expositor", async () => {
    await sell("CASH");
    expect((await settleDisplay(actor, displayId, { counts: [] })).ok).toBe(true);
    const [target] = await undoable("SETTLEMENT");
    expect((await undoDisplayActivity({ ...actor, tenantId: "outra" }, displayId, target)).ok).toBe(false);
    const other = await prisma.display.create({ data: { tenantId, code: `OUTRO-${code}`, status: "INSTALLED" } });
    expect((await undoDisplayActivity(actor, other.id, target)).ok).toBe(false);
    expect(await prisma.displaySettlement.count({ where: { displayId } })).toBe(1);
  });
});
