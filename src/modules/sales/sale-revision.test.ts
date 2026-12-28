import { describe, expect, it } from "vitest";
import { reviseSaleLines, saleRevisionBlock, type RevisionLine } from "./sale-revision";

const line = (itemId: string, name: string, unitPrice: number, extra: Partial<RevisionLine> = {}): RevisionLine => ({
  itemId,
  productId: `p-${itemId}`,
  variantId: null,
  name,
  categoryName: null,
  quantity: 1,
  unitPrice,
  discount: 0,
  ...extra,
});
const product = (name: string, unitPrice: number, categoryName: string | null = null) => ({
  productId: `novo-${name}`,
  variantId: null,
  name,
  categoryName,
  unitPrice,
});
const capinha = line("a", "Capinha iPhone 13", 30, { categoryName: "Capas" });
const pelicula = line("b", "Película 3D iPhone 13", 30, { categoryName: "Película", discount: 20 });

describe("reviseSaleLines", () => {
  it("usa o preço do produto novo e a quantidade da venda", () => {
    const r = reviseSaleLines([line("a", "Cabo", 25, { quantity: 2 })], new Map([["a", product("Fonte", 40)]]));
    expect(r).toMatchObject({ ok: true, total: 80, discount: 0 });
  });
  it("não leva o desconto do produto antigo para o novo", () => {
    const r = reviseSaleLines([line("a", "Cabo", 25, { discount: 10 })], new Map([["a", product("Fonte", 40)]]));
    expect(r).toMatchObject({ ok: true, total: 40, discount: 0 });
  });
  it("mantém o combo ao trocar película por película 3D", () => {
    const r = reviseSaleLines([capinha, pelicula], new Map([["b", product("Película 3D iPhone 14", 30, "Película")]]));
    expect(r).toMatchObject({ ok: true, total: 40, discount: 20 });
  });
  it("não deixa tirar a capinha e ficar com o desconto dela", () => {
    const r = reviseSaleLines([capinha, pelicula], new Map([["a", product("Cabo", 25)]]));
    expect(r.ok).toBe(false);
  });
  it("não mexe em nada quando o produto escolhido é o mesmo", () => {
    const same = { productId: "p-a", variantId: null, name: "Capinha", categoryName: "Capas", unitPrice: 99 };
    expect(reviseSaleLines([capinha], new Map([["a", same]]))).toMatchObject({ ok: true, total: 30 });
  });
});

describe("saleRevisionBlock", () => {
  const ok = { status: "COMPLETED", registerStatus: "OPEN", methods: ["CASH"], total: 10, convenioDiscount: 0, commissionPaid: false };
  it("libera a venda comum do caixa aberto", () => expect(saleRevisionBlock(ok)).toBeNull());
  it.each([
    { status: "CANCELLED" },
    { registerStatus: "CLOSED" },
    { methods: ["CASH", "FIADO"] },
    { methods: ["STORE_CREDIT"] },
    { methods: ["CREDITO_EFICAZ"] },
    { convenioDiscount: 5 },
    { commissionPaid: true },
    { total: 0 },
  ])("bloqueia %o", (change) => expect(saleRevisionBlock({ ...ok, ...change })).not.toBeNull());
});
