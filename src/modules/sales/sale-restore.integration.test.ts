/** Desfazer cancelamento e apagar crédito de loja: estoque, saldo, extrato e pagamento mudam juntos. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { deleteStoreCredit, editSaleCancelCredit, grantManualStoreCredit, zeroCustomerStoreCredit } from "@/modules/customers/customer-service";
import { cancelSale } from "./sale-service";
import { restoreCancelledSale } from "./sale-restore-service";

const SUBDOMAIN = "qa-sale-restore-test";
let actor: { tenantId: string; id: string; name: string };
let registerId: string;
let customerId: string;
let productId: string;
let number = 800000;

async function cleanup() {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (!previous) return;
  await prisma.sale.deleteMany({ where: { tenantId: previous.id } });
  await prisma.tenant.delete({ where: { id: previous.id } });
}

beforeAll(async () => {
  await cleanup();
  const tenant = await prisma.tenant.create({
    data: { name: "QA Reativar", tradeName: "QA Reativar", document: `qa-res-${Date.now()}`, phone: "(47) 3000-0004", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` },
  });
  const tenantId = tenant.id;
  const user = await prisma.user.create({ data: { tenantId, name: "Admin QA", email: `a@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" } });
  actor = { tenantId, id: user.id, name: user.name };
  registerId = (await prisma.cashRegister.create({ data: { tenantId, openedById: user.id, openingAmount: 0, status: "CLOSED" } })).id;
  const [category, supplier] = await Promise.all([
    prisma.category.create({ data: { tenantId, name: "Cat QA" } }),
    prisma.supplier.create({ data: { tenantId, name: "Forn QA", phone: "(11) 3000-0000" } }),
  ]);
  productId = (
    await prisma.product.create({
      data: { tenantId, name: "Antena QA", internalCode: "QA-RES", categoryId: category.id, supplierId: supplier.id, costPrice: 10, salePrice: 35, catalogPrice: 35, stockQty: 10, minStock: 0, active: true },
    })
  ).id;
});
afterAll(cleanup);

/** Cada teste começa com cliente novo, saldo zero e 10 no estoque. */
beforeEach(async () => {
  customerId = (await prisma.customer.create({ data: { tenantId: actor.tenantId, name: "Cliente QA" } })).id;
  await prisma.product.update({ where: { id: productId }, data: { stockQty: 10 } });
});

/** 2 antenas, R$ 70,00: já baixa o estoque e soma no cliente, como a venda de verdade. */
async function sell(method: "DEBIT" | "CASH" | "FIADO" = "DEBIT") {
  number += 1;
  await prisma.product.update({ where: { id: productId }, data: { stockQty: { decrement: 2 } } });
  await prisma.customer.update({ where: { id: customerId }, data: { totalSpent: { increment: 70 } } });
  return prisma.sale.create({
    data: {
      tenantId: actor.tenantId, number, cashRegisterId: registerId, sellerId: actor.id, customerId, subtotal: 70, total: 70, costTotal: 20,
      ...(method === "CASH" && { cashReceived: 100, changeAmount: 30 }),
      items: { create: { productId, nameSnapshot: "Antena QA", quantity: 2, unitPrice: 35, unitCost: 10, total: 70 } },
      payments: { create: { method, amount: 70 } },
    },
  });
}
async function cancel(id: string, skipCredit = false) {
  expect(await cancelSale(actor.tenantId, id, actor.id, "QA cancelar", null, skipCredit)).toEqual({ ok: true });
}
const restore = (id: string, payWith: "ORIGINAL" | "STORE_CREDIT" = "ORIGINAL") => restoreCancelledSale(actor, id, { payWith, reason: "QA motivo" });

async function state(saleId: string) {
  const [customer, product, sale, moves] = await Promise.all([
    prisma.customer.findUniqueOrThrow({ where: { id: customerId } }),
    prisma.product.findUniqueOrThrow({ where: { id: productId } }),
    prisma.sale.findUniqueOrThrow({ where: { id: saleId }, include: { payments: true, edits: true } }),
    prisma.customerCreditMovement.findMany({ where: { customerId }, orderBy: { createdAt: "asc" } }),
  ]);
  const extract = moves.reduce((sum, m) => sum + (m.type === "GRANTED" || m.type === "ADJUSTED_ADD" ? 1 : -1) * Number(m.amount), 0);
  // O extrato sempre bate com o saldo.
  expect(extract).toBe(Number(customer.creditBalance));
  return {
    credit: Number(customer.creditBalance), spent: Number(customer.totalSpent), stock: product.stockQty, status: sale.status,
    payments: sale.payments.map((p) => `${p.method}:${p.amount}`), moves: moves.map((m) => `${m.type}:${m.amount}`), edits: sale.edits.length,
  };
}

describe("restoreCancelledSale", () => {
  it("troca no crédito lançada no débito: a nota volta paga com crédito e o saldo zera", async () => {
    const first = await sell();
    await cancel(first.id); // gera R$ 70,00
    const second = await sell(); // deveria ter usado o crédito
    await cancel(second.id, true); // cancelada sem gerar crédito
    expect(await state(second.id)).toMatchObject({ credit: 70, spent: 0, stock: 10, status: "CANCELLED" });

    expect(await restore(second.id, "STORE_CREDIT")).toMatchObject({ ok: true, total: 70 });
    expect(await state(second.id)).toEqual({
      credit: 0, spent: 70, stock: 8, status: "COMPLETED", payments: ["STORE_CREDIT:70"], moves: ["GRANTED:70", "REDEEMED:70"], edits: 1,
    });
    // Segundo clique não faz nada.
    expect((await restore(second.id, "STORE_CREDIT")).ok).toBe(false);
    expect((await state(second.id)).stock).toBe(8);
  });

  it("com o pagamento original, retira o crédito gerado e mantém o troco", async () => {
    const sale = await sell("CASH");
    await cancel(sale.id);
    expect((await restore(sale.id)).ok).toBe(true);
    expect(await state(sale.id)).toMatchObject({ credit: 0, spent: 70, stock: 8, payments: ["CASH:70"], moves: ["GRANTED:70", "ADJUSTED_REMOVE:70"] });
    expect(Number((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).changeAmount)).toBe(30);
  });

  it("sem crédito, sem estoque, com fiado ou de outra loja: nada muda", async () => {
    const sale = await sell();
    await cancel(sale.id, true);
    const before = await state(sale.id);
    expect((await restore(sale.id, "STORE_CREDIT")).ok).toBe(false);
    expect((await restoreCancelledSale({ ...actor, tenantId: "outra-loja" }, sale.id, { payWith: "ORIGINAL", reason: "QA" })).ok).toBe(false);
    expect(await state(sale.id)).toEqual(before);
    await prisma.product.update({ where: { id: productId }, data: { stockQty: 1 } });
    expect(await restore(sale.id)).toMatchObject({ ok: false, error: expect.stringContaining("Estoque insuficiente") });
    expect(await state(sale.id)).toEqual({ ...before, stock: 1 });
    await prisma.product.update({ where: { id: productId }, data: { stockQty: 10 } });
    const fiado = await sell("FIADO");
    await cancel(fiado.id, true);
    expect((await restore(fiado.id)).ok).toBe(false);
  });

  it("crédito gerado que o cliente já gastou impede desfazer", async () => {
    const sale = await sell();
    await cancel(sale.id);
    await zeroCustomerStoreCredit(actor.tenantId, customerId, "QA", actor.id);
    expect((await restore(sale.id)).ok).toBe(false);
    expect(await state(sale.id)).toMatchObject({ status: "CANCELLED", stock: 10, credit: 0 });
  });
});

describe("deleteStoreCredit", () => {
  const creditId = async (type: "GRANTED" | "ADJUSTED_ADD") => (await prisma.customerCreditMovement.findFirstOrThrow({ where: { customerId, type } })).id;

  it("apaga o crédito dado à mão e só ele", async () => {
    const sale = await sell();
    await cancel(sale.id);
    await grantManualStoreCredit(actor.tenantId, customerId, 25.5, "QA errado", actor.id);
    const id = await creditId("ADJUSTED_ADD");
    expect((await deleteStoreCredit("outra-loja", id)).ok).toBe(false);
    expect(await deleteStoreCredit(actor.tenantId, id)).toMatchObject({ ok: true, removed: 25.5 });
    expect(await state(sale.id)).toMatchObject({ credit: 70, moves: ["GRANTED:70"] });
    expect((await deleteStoreCredit(actor.tenantId, id)).ok).toBe(false);
  });

  it("crédito de venda já corrigido some com a correção e tira só o que ainda valia", async () => {
    const sale = await sell();
    await cancel(sale.id);
    const id = await creditId("GRANTED");
    await editSaleCancelCredit(actor.tenantId, id, 35, "só um item", actor.id);
    expect(await deleteStoreCredit(actor.tenantId, id)).toMatchObject({ ok: true, removed: 35 });
    expect(await state(sale.id)).toMatchObject({ credit: 0, moves: [], status: "CANCELLED" });
  });

  it("não apaga crédito já usado, nem um lançamento de saída", async () => {
    const sale = await sell();
    await cancel(sale.id);
    await zeroCustomerStoreCredit(actor.tenantId, customerId, "QA", actor.id);
    expect((await deleteStoreCredit(actor.tenantId, await creditId("GRANTED"))).ok).toBe(false);
    const out = await prisma.customerCreditMovement.findFirstOrThrow({ where: { customerId, type: "ADJUSTED_REMOVE" } });
    expect((await deleteStoreCredit(actor.tenantId, out.id)).ok).toBe(false);
    expect(await state(sale.id)).toMatchObject({ credit: 0, moves: ["GRANTED:70", "ADJUSTED_REMOVE:70"] });
  });
});
