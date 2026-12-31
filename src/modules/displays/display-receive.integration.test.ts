/**
 * Recebimento pelo topo da ficha do expositor (`receiveFromDisplay`): acerta as
 * vendas do portal, desconta o cartão que caiu na máquina da loja, aceita valor
 * parcial e lança no Caixa dos Expositores. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createResellerSale } from "@/modules/reseller-portal/pdv-service";
import { createDisplayCashEntry, getDisplayCashOverview } from "./display-cash-service";
import {
  getDisplayBalance,
  getDisplayIndicators,
  getDisplaysOverview,
  getPendingPdvSales,
  receiveFromDisplay,
  settleDisplay,
} from "./display-service";

const SUBDOMAIN = "qa-display-receive-test";

let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let resellerId: string;
let productId: string;
let displayId: string;
let code = 0;

async function owed() {
  return (await getDisplayBalance(tenantId, displayId, await getPendingPdvSales(tenantId, displayId))).balance;
}
async function sell(paymentMethod: "CASH" | "PIX" | "DEBIT" | "CREDIT", quantity = 1) {
  const result = await createResellerSale(tenantId, resellerId, {
    displayId, paymentMethod, clientRequestId: `req-${Math.random().toString(36).slice(2)}`, items: [{ productId, quantity }],
  });
  expect(result.ok).toBe(true);
}
const cash = () => getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()));

beforeAll(async () => {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) await prisma.tenant.delete({ where: { id: previous.id } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Receber", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: "Ponto QA", status: "ACTIVE" } })).id;
  productId = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 50, costPrice: 10 } })).id;
});

// Venda R$ 50,00 e repasse R$ 40,00, num expositor novo a cada teste.
beforeEach(async () => {
  code += 1;
  displayId = (await prisma.display.create({ data: { tenantId, code: `EXP-${code}`, resellerId, status: "INSTALLED" } })).id;
  await prisma.displayItem.create({ data: { tenantId, displayId, productId, quantity: 10, unitPrice: 50, transferPrice: 40 } });
});

afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("receiveFromDisplay", () => {
  it("recebe parte em dinheiro: entra no caixa, e o resto continua devido", async () => {
    await sell("CASH", 2);
    expect(await owed()).toBe(80);
    const before = await cash();
    const result = await receiveFromDisplay(actor, displayId, { amount: 55, paymentMethod: "CASH" });
    expect(result).toMatchObject({ ok: true, data: { remaining: 25 } });
    expect(await owed()).toBe(25);
    expect((await cash()).balance).toBe(before.balance + 55);
    // O saldo de produtos do expositor não muda sem contagem.
    expect((await prisma.displayItem.findFirstOrThrow({ where: { displayId } })).quantity).toBe(8);
  });

  it("desconta o cartão, que não entra no Caixa dos Expositores", async () => {
    await sell("CASH", 3);
    await sell("CREDIT");
    expect(await owed()).toBe(110); // 4 × 40 − 50
    const before = await cash();
    expect((await receiveFromDisplay(actor, displayId, { amount: 110, paymentMethod: "CASH" })).ok).toBe(true);
    expect(await owed()).toBe(0);
    const after = await cash();
    expect(after.balance).toBe(before.balance + 110);
    expect(after.monthOther).toBe(before.monthOther);
  });

  it("Pix entra no caixa à parte e não pode ser retirado como dinheiro", async () => {
    await sell("PIX");
    const before = await cash();
    expect((await receiveFromDisplay(actor, displayId, { amount: 40, paymentMethod: "PIX" })).ok).toBe(true);
    const after = await cash();
    expect(after.monthOther).toBe(before.monthOther + 40);
    expect(after.balance).toBe(before.balance);
    const out = await createDisplayCashEntry(actor, { type: "OUT", amount: after.balance + 1, description: "Retirada QA" });
    expect(out.ok).toBe(false);
  });

  it("acima do que ele deve é recusado e nada fica gravado", async () => {
    await sell("CASH");
    const entries = await prisma.displayCashEntry.count({ where: { tenantId } });
    expect((await receiveFromDisplay(actor, displayId, { amount: 40.01, paymentMethod: "CASH" })).ok).toBe(false);
    expect(await prisma.displaySettlement.count({ where: { displayId } })).toBe(0);
    expect(await prisma.displayCashEntry.count({ where: { tenantId } })).toBe(entries);
    expect(await owed()).toBe(40);
  });

  it("abate o acerto mais antigo primeiro", async () => {
    await sell("CASH");
    const old = await settleDisplay(actor, displayId, { counts: [] });
    await sell("CASH");
    await receiveFromDisplay(actor, displayId, { amount: 50, paymentMethod: "CASH" });
    const rows = await prisma.displaySettlement.findMany({ where: { displayId }, orderBy: { createdAt: "asc" } });
    expect(old.ok && old.data.settlementId).toBe(rows[0].id);
    expect(rows.map((r) => Number(r.paidAmount))).toEqual([40, 10]);
    expect(rows[0].paidAt).not.toBeNull();
    expect(rows[1].paidAt).toBeNull();
  });

  it("cartão maior que a dívida: o acerto avisa quanto a loja devolve", async () => {
    await sell("DEBIT");
    const result = await settleDisplay(actor, displayId, { counts: [] });
    expect(result).toMatchObject({ ok: true, data: { cardExcess: 10 } });
    const s = await prisma.displaySettlement.findFirstOrThrow({ where: { displayId } });
    expect(s.paidAt).not.toBeNull();
    expect(s.notes).toContain("devolve");
  });

  it("dois cliques com o valor total recebem uma vez só", async () => {
    await sell("CASH");
    const input = { amount: 40, paymentMethod: "CASH" as const };
    const results = await Promise.all([receiveFromDisplay(actor, displayId, input), receiveFromDisplay(actor, displayId, input)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await owed()).toBe(0);
  });

  it("o a receber geral desconta o cartão e bate com a ficha, antes e depois do acerto", async () => {
    // Os outros testes deixam dívidas em outros expositores: compara pela diferença.
    const general = async () =>
      (await getDisplayIndicators(tenantId, new Date(Date.now() - 86_400_000), new Date(Date.now() + 86_400_000))).receivable;
    const open = async () => (await getDisplaysOverview(tenantId)).totals;
    const [generalBefore, openBefore] = [await general(), await open()];
    await sell("CASH");
    await sell("CASH");
    await sell("DEBIT");
    expect(await owed()).toBe(70);
    expect((await general()) - generalBefore).toBeCloseTo(70, 2);
    const after = await open();
    expect(after.unsettledPdvTransfer - openBefore.unsettledPdvTransfer).toBeCloseTo(70, 2);
    expect(after.unsettledPdvSales - openBefore.unsettledPdvSales).toBe(3);
    await settleDisplay(actor, displayId, { counts: [] });
    expect(await owed()).toBe(70);
    expect((await general()) - generalBefore).toBeCloseTo(70, 2);
  }, 60_000);
});
