/** Testes de integração de `reviseSale`: estoque, total, troco e cliente mudam juntos. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { reviseSale } from "./sale-revision-service";

const SUBDOMAIN = "qa-sale-revision-test";
const PHOTO = new Uint8Array([0xff, 0xd8, 1, 2, 3]);

let actor: { tenantId: string; id: string; name: string };
let registerId: string;
let customerId: string;
let cabo: string;
let fonte: string;
let number = 700000;

async function cleanup() {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (!previous) return;
  await prisma.sale.deleteMany({ where: { tenantId: previous.id } });
  await prisma.tenant.delete({ where: { id: previous.id } });
}

const stock = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQty;

/** 1 cabo de R$ 25,00 pago com `payments`. */
function newSale(
  payments: { method: "CASH" | "PIX" | "CREDIT" | "FIADO"; amount: number }[] = [{ method: "CASH", amount: 25 }],
  extra: { cashReceived?: number; changeAmount?: number; status?: "CANCELLED"; cashRegisterId?: string } = {}
) {
  number += 1;
  return prisma.sale.create({
    data: {
      tenantId: actor.tenantId,
      number,
      cashRegisterId: registerId,
      sellerId: actor.id,
      customerId,
      subtotal: 25,
      total: 25,
      costTotal: 5,
      ...extra,
      items: { create: { productId: cabo, nameSnapshot: "Cabo", quantity: 1, unitPrice: 25, unitCost: 5, total: 25 } },
      payments: { create: payments },
    },
    include: { items: true },
  });
}

beforeAll(async () => {
  await cleanup();
  const tenant = await prisma.tenant.create({
    data: {
      name: "QA Edição de Venda",
      tradeName: "QA Edição de Venda",
      document: `qa-rev-${Date.now()}`,
      phone: "(47) 3000-0004",
      subdomain: SUBDOMAIN,
      email: `admin@${SUBDOMAIN}.qa.test`,
    },
  });
  const seller = await prisma.user.create({
    data: { tenantId: tenant.id, name: "Vendedor QA", email: `v@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "SELLER" },
  });
  actor = { tenantId: tenant.id, id: seller.id, name: seller.name };
  registerId = (await prisma.cashRegister.create({ data: { tenantId: tenant.id, openedById: seller.id, openingAmount: 0 } })).id;
  customerId = (await prisma.customer.create({ data: { tenantId: tenant.id, name: "Cliente QA", totalSpent: 100 } })).id;
  const [category, supplier] = await Promise.all([
    prisma.category.create({ data: { tenantId: tenant.id, name: "Cat QA" } }),
    prisma.supplier.create({ data: { tenantId: tenant.id, name: "Forn QA", phone: "(11) 3000-0000" } }),
  ]);
  const product = (name: string, costPrice: number, salePrice: number) =>
    prisma.product.create({
      data: {
        tenantId: tenant.id, name, internalCode: `QA-REV-${name}-${Date.now()}`, barcode: `QAREV${name}${Date.now()}`,
        categoryId: category.id, supplierId: supplier.id, costPrice, salePrice, catalogPrice: salePrice,
        stockQty: 100, minStock: 0, active: true,
      },
    });
  cabo = (await product("Cabo", 5, 25)).id;
  fonte = (await product("Fonte", 12, 40)).id;
});

afterAll(cleanup);

describe("reviseSale", () => {
  it("combina duas formas de pagamento e guarda quem editou, o que mudou e a foto", async () => {
    const sale = await newSale();
    const result = await reviseSale(actor, sale.id, { editorId: actor.id, swaps: [], payments: [{ method: "PIX", amount: 15 }, { method: "CASH", amount: 10 }] }, PHOTO);
    expect(result.ok).toBe(true);
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: { payments: true, edits: true } });
    expect(after.payments.map((p) => `${p.method}:${p.amount}`).sort()).toEqual(["CASH:10", "PIX:15"]);
    expect(Number(after.total)).toBe(25);
    expect(after.editedById).toBe(actor.id);
    expect(after.edits).toHaveLength(1);
    expect(after.edits[0].userName).toBe("Vendedor QA");
    expect(after.edits[0].summary).toContain("Pagamento: Dinheiro");
    expect(after.edits[0].photo).toHaveLength(PHOTO.length);
  });

  it("troca o produto: estoque dos dois, total, custo e total do cliente", async () => {
    const [caboBefore, fonteBefore] = await Promise.all([stock(cabo), stock(fonte)]);
    const spent = Number((await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).totalSpent);
    const sale = await newSale();
    const result = await reviseSale(
      actor, sale.id,
      { editorId: actor.id, swaps: [{ itemId: sale.items[0].id, productId: fonte, variantId: null }], payments: [{ method: "PIX", amount: 40 }] },
      PHOTO
    );
    expect(result).toMatchObject({ ok: true, productsChanged: true });
    expect(await stock(cabo)).toBe(caboBefore + 1);
    expect(await stock(fonte)).toBe(fonteBefore - 1);
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: { items: true } });
    expect([Number(after.total), Number(after.subtotal), Number(after.costTotal)]).toEqual([40, 40, 12]);
    expect(after.items[0]).toMatchObject({ productId: fonte, nameSnapshot: "Fonte" });
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
    expect(Number(customer.totalSpent)).toBe(spent + 15);
    const moves = await prisma.stockMovement.findMany({ where: { saleId: sale.id } });
    expect(moves.map((m) => `${m.type}:${m.quantity}`).sort()).toEqual(["CANCEL_RETURN:1", "SALE:-1"]);
  });

  it("acerta o troco quando parte do dinheiro vira Pix", async () => {
    const sale = await newSale([{ method: "CASH", amount: 25 }], { cashReceived: 50, changeAmount: 25 });
    await reviseSale(actor, sale.id, { editorId: actor.id, swaps: [], payments: [{ method: "CASH", amount: 5 }, { method: "PIX", amount: 20 }] }, PHOTO);
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect([Number(after.cashReceived), Number(after.changeAmount)]).toEqual([50, 45]);
  });

  it("recusa soma diferente do total, três formas e edição sem mudança", async () => {
    const sale = await newSale();
    const run = (payments: { method: "CASH" | "PIX" | "DEBIT"; amount: number }[]) => reviseSale(actor, sale.id, { editorId: actor.id, swaps: [], payments }, PHOTO);
    expect((await run([{ method: "PIX", amount: 20 }])).ok).toBe(false);
    expect((await run([{ method: "PIX", amount: 5 }, { method: "CASH", amount: 5 }, { method: "DEBIT", amount: 15 }])).ok).toBe(false);
    expect((await run([{ method: "CASH", amount: 25 }])).ok).toBe(false);
    expect(await prisma.saleEdit.count({ where: { saleId: sale.id } })).toBe(0);
  });

  it("recusa venda cancelada, com fiado, de caixa fechado e de outra empresa", async () => {
    const closed = await prisma.cashRegister.create({
      data: { tenantId: actor.tenantId, openedById: actor.id, openingAmount: 0, status: "CLOSED" },
    });
    const payments = [{ method: "PIX" as const, amount: 25 }];
    const sales = await Promise.all([
      newSale(undefined, { status: "CANCELLED" }),
      newSale([{ method: "FIADO", amount: 25 }]),
      newSale(undefined, { cashRegisterId: closed.id }),
    ]);
    for (const sale of sales) expect((await reviseSale(actor, sale.id, { editorId: actor.id, swaps: [], payments }, PHOTO)).ok).toBe(false);
    const other = await newSale();
    expect((await reviseSale({ ...actor, tenantId: "outra" }, other.id, { editorId: actor.id, swaps: [], payments }, PHOTO)).ok).toBe(false);
  });

  it("duas trocas ao mesmo tempo não devolvem o estoque duas vezes", async () => {
    const before = await stock(cabo);
    const sale = await newSale();
    const input = { editorId: actor.id, swaps: [{ itemId: sale.items[0].id, productId: fonte, variantId: null }], payments: [{ method: "PIX" as const, amount: 40 }] };
    const results = await Promise.all([reviseSale(actor, sale.id, input, PHOTO), reviseSale(actor, sale.id, input, PHOTO)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await stock(cabo)).toBe(before + 1);
  });

  it("guarda quem fez a troca quando não é o login aberto, e recusa nome de fora", async () => {
    const other = await prisma.user.create({
      data: { tenantId: actor.tenantId, name: "Outra Pessoa", email: `outra-${Date.now()}@qa.test`, passwordHash: "qa", role: "SELLER" },
    });
    const payments = [{ method: "PIX" as const, amount: 25 }];
    const sale = await newSale();
    expect((await reviseSale(actor, sale.id, { editorId: "ninguem", swaps: [], payments }, PHOTO)).ok).toBe(false);
    expect(await reviseSale(actor, sale.id, { editorId: other.id, swaps: [], payments }, PHOTO)).toMatchObject({
      ok: true,
      editorName: "Outra Pessoa",
    });
    const after = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: { edits: true } });
    expect(after.editedById).toBe(other.id);
    expect(after.sellerId).toBe(sale.sellerId);
    expect(after.edits[0].userName).toBe("Outra Pessoa");
    expect(after.edits[0].summary).toContain(`Login aberto: ${actor.name}`);
  });
});
