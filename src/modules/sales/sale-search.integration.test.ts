/** Testes de integração da busca de Vendas: qualquer dia, sem acento, e nunca a venda de outra loja. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { parseSaleSearch } from "./sale-search";
import { searchSaleIds } from "./sale-search-service";

const SUBDOMAINS = ["qa-sale-search-a", "qa-sale-search-b"];
const shops: { tenantId: string; old: string; cancelled: string; osPayment: string }[] = [];

async function cleanup() {
  for (const subdomain of SUBDOMAINS) {
    const tenant = await prisma.tenant.findUnique({ where: { subdomain }, select: { id: true } });
    if (!tenant) continue;
    const where = { tenantId: tenant.id };
    await prisma.repairOrderPayment.deleteMany({ where });
    await prisma.repairOrder.deleteMany({ where });
    await prisma.sale.deleteMany({ where });
    await prisma.tenant.delete({ where: { id: tenant.id } });
  }
}

/** Mesmos dados nas duas lojas: uma venda de meses atrás, uma cancelada e uma OS recebida. */
async function createShop(subdomain: string) {
  const { id: tenantId } = await prisma.tenant.create({
    data: { name: subdomain, tradeName: subdomain, document: `${subdomain}-${Date.now()}`, phone: "(47) 3000-0004", subdomain, email: `admin@${subdomain}.qa.test` },
  });
  const seller = await prisma.user.create({
    data: { tenantId, name: "Antônio QA", email: `v@${subdomain}.qa.test`, passwordHash: "qa", role: "SELLER" },
  });
  const register = await prisma.cashRegister.create({ data: { tenantId, openedById: seller.id, openingAmount: 0 } });
  const customer = await prisma.customer.create({
    data: { tenantId, name: "José da Conceição", phone: "(11) 98765-4321", document: "529.982.247-25" },
  });
  const category = await prisma.category.create({ data: { tenantId, name: "Cat QA" } });
  const supplier = await prisma.supplier.create({ data: { tenantId, name: "Forn QA", phone: "(11) 3000-0000" } });
  const product = await prisma.product.create({
    data: {
      tenantId, name: "Película 100% vidro", internalCode: `${subdomain}-1`, barcode: "7891234567895", categoryId: category.id,
      supplierId: supplier.id, costPrice: 5, salePrice: 50, catalogPrice: 50, stockQty: 10, minStock: 0, active: true,
    },
  });
  const sale = (number: number, createdAt: string, extra: object) =>
    prisma.sale.create({
      data: { tenantId, number, cashRegisterId: register.id, sellerId: seller.id, subtotal: 50, total: 50, costTotal: 5, createdAt: new Date(createdAt), ...extra },
    });
  const old = await sale(11703, "2026-03-10T15:00:00Z", {
    customerId: customer.id,
    items: { create: { productId: product.id, nameSnapshot: "Película 100% vidro", quantity: 1, unitPrice: 50, unitCost: 5, total: 50 } },
  });
  const cancelled = await sale(11704, "2026-08-10T15:00:00Z", { status: "CANCELLED", subtotal: 1250.5, total: 1250.5 });
  const order = await prisma.repairOrder.create({
    data: { tenantId, number: 189, customerId: customer.id, sellerId: seller.id, createdById: seller.id, brand: "Apple", model: "iPhone 11" },
  });
  const osPayment = await prisma.repairOrderPayment.create({
    data: { tenantId, repairOrderId: order.id, cashRegisterId: register.id, method: "PIX", amount: 80, createdById: seller.id },
  });
  shops.push({ tenantId, old: old.id, cancelled: cancelled.id, osPayment: osPayment.id });
}

beforeAll(async () => {
  await cleanup();
  for (const subdomain of SUBDOMAINS) await createShop(subdomain);
});
afterAll(cleanup);

const search = (text: string, options: Partial<Parameters<typeof searchSaleIds>[2]> = {}) =>
  searchSaleIds(shops[0].tenantId, parseSaleSearch(text)!, { includeOs: true, ...options });

describe("searchSaleIds", () => {
  it.each(["11703", "#11703", "pelicula", "PELÍCULA vidro", "100%", "jose pelicula", "7891234567895"])(
    "%s acha só a venda antiga desta loja",
    async (text) => expect(await search(text)).toEqual({ saleIds: [shops[0].old], osPaymentIds: [], hasMore: false })
  );

  it.each(["conceicao", "11987654321", "+55 11 98765-4321", "529.982.247-25"])("%s acha a venda e a OS do cliente", async (text) => {
    expect(await search(text)).toEqual({ saleIds: [shops[0].old], osPaymentIds: [shops[0].osPayment], hasMore: false });
  });

  it("vendedor traz todas, das mais novas para as mais antigas", async () => {
    expect((await search("antonio")).saleIds).toEqual([shops[0].cancelled, shops[0].old]);
  });

  it("valor, OS e aparelho", async () => {
    expect((await search("1.250,50")).saleIds).toEqual([shops[0].cancelled]);
    expect(await search("OS 189")).toMatchObject({ saleIds: [], osPaymentIds: [shops[0].osPayment] });
    expect((await search("iphone 11")).osPaymentIds).toEqual([shops[0].osPayment]);
  });

  it("respeita a situação escolhida e quem não vê OS", async () => {
    expect((await search("antonio", { status: "COMPLETED" })).saleIds).toEqual([shops[0].old]);
    expect((await search("conceicao", { includeOs: false })).osPaymentIds).toEqual([]);
  });

  it("nada parecido, coringas e aspas não trazem tudo", async () => {
    for (const text of ["_", "%%", "jose inexistente", "' OR 1=1 --"]) {
      expect((await search(text)).saleIds).toEqual([]);
    }
  });
});
