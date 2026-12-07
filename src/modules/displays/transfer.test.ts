import { describe, it, expect } from "vitest";
import { pinSchema, resellerSaleSchema } from "@/lib/validations/display";
import { applyDiscounts, gainMargin, parseMoneyInput, resolveTransferPrice, summarizeLines, unitGain } from "./transfer";

describe("repasse da consignação", () => {
  it("exemplo do pedido: venda 20, repasse 9 → ganho 11, margem 55%", () => {
    expect(unitGain(20, 9)).toBe(11);
    expect(gainMargin(20, 9)).toBe(55);
  });

  it("10 unidades: 200 vendidos, 90 de repasse, 110 de ganho", () => {
    expect(summarizeLines([{ quantity: 10, unitPrice: 20, transferPrice: 9 }])).toEqual({
      units: 10,
      total: 200,
      transfer: 90,
      gain: 110,
    });
  });

  it("prioridade: item → revendedor → padrão → preço inteiro", () => {
    expect(resolveTransferPrice({ unitPrice: 20, itemTransfer: 9, resellerTransfer: 8, defaultTransfer: 7 })).toBe(9);
    expect(resolveTransferPrice({ unitPrice: 20, itemTransfer: null, resellerTransfer: 8, defaultTransfer: 7 })).toBe(8);
    expect(resolveTransferPrice({ unitPrice: 20, defaultTransfer: 7 })).toBe(7);
    expect(resolveTransferPrice({ unitPrice: 20 })).toBe(20);
  });

  it("repasse nunca passa do preço nem fica negativo; ganho nunca negativo", () => {
    expect(resolveTransferPrice({ unitPrice: 20, itemTransfer: 25 })).toBe(20);
    expect(resolveTransferPrice({ unitPrice: 20, itemTransfer: -1 })).toBe(0);
    expect(unitGain(10, 12)).toBe(0);
    expect(gainMargin(0, 0)).toBe(0);
  });

  it("lê valores digitados no padrão brasileiro", () => {
    expect(parseMoneyInput("12,50")).toBe(12.5);
    expect(parseMoneyInput("1.234,56")).toBe(1234.56);
    expect(parseMoneyInput("19.90")).toBe(19.9);
    expect(parseMoneyInput("0")).toBe(0);
    expect(parseMoneyInput("")).toBeNull();
    expect(parseMoneyInput("abc")).toBeNull();
  });
});

describe("validação do portal", () => {
  it("PIN: 4 a 6 números", () => {
    expect(pinSchema.safeParse("2468").success).toBe(true);
    expect(pinSchema.safeParse("123456").success).toBe(true);
    expect(pinSchema.safeParse("123").success).toBe(false);
    expect(pinSchema.safeParse("1234567").success).toBe(false);
    expect(pinSchema.safeParse("12a4").success).toBe(false);
    expect(pinSchema.safeParse("dddd").success).toBe(false);
  });

  it("venda: só Pix, dinheiro, débito ou crédito, e carrinho com itens", () => {
    const base = { displayId: "d1", clientRequestId: "req-12345678", items: [{ productId: "p1", quantity: 1 }] };
    expect(resellerSaleSchema.safeParse({ ...base, paymentMethod: "PIX" }).success).toBe(true);
    expect(resellerSaleSchema.safeParse({ ...base, paymentMethod: "FIADO" }).success).toBe(false);
    expect(resellerSaleSchema.safeParse({ ...base, paymentMethod: "PIX", items: [] }).success).toBe(false);
  });
});

describe("descontos no PDV do portal", () => {
  const cabo = { productId: "cabo", quantity: 2, listPrice: 20, transferPrice: 9 };
  const fone = { productId: "fone", quantity: 1, listPrice: 40, transferPrice: 25 };

  it("sem desconto: igual ao preço de tabela", () => {
    const r = applyDiscounts([cabo, fone]);
    expect(r).toMatchObject({ subtotal: 80, total: 80, transfer: 43, gain: 37, discountTotal: 0, belowTransfer: false, loss: 0 });
  });

  it("desconto por produto em R$ e em % sai do ganho; repasse intacto", () => {
    const r = applyDiscounts([
      { ...cabo, discount: { type: "AMOUNT", value: 4 } },
      { ...fone, discount: { type: "PERCENT", value: 10 } },
    ]);
    expect(r.lines[0]).toMatchObject({ unitPrice: 18, total: 36, discountAmount: 4, transfer: 18, gain: 18 });
    expect(r.lines[1]).toMatchObject({ unitPrice: 36, total: 36, discountAmount: 4, transfer: 25, gain: 11 });
    expect(r).toMatchObject({ total: 72, transfer: 43, discountTotal: 8, gain: 29 });
  });

  it("desconto no total é rateado proporcionalmente", () => {
    const r = applyDiscounts([cabo, fone], { type: "AMOUNT", value: 8 });
    // 40 e 40 → 4 de cada
    expect(r.lines.map((l) => l.total)).toEqual([36, 36]);
    expect(r).toMatchObject({ total: 72, discountTotal: 8, transfer: 43 });
  });

  it("abaixo do repasse: ganho negativo e prejuízo informado, repasse continua cheio", () => {
    const r = applyDiscounts([{ ...fone, discount: { type: "AMOUNT", value: 20 } }]);
    expect(r.lines[0]).toMatchObject({ unitPrice: 20, total: 20, transfer: 25, gain: -5 });
    expect(r).toMatchObject({ belowTransfer: true, loss: 5, gain: -5, transfer: 25 });
  });

  it("brinde: 100% de desconto vira venda de R$ 0,00 com prejuízo igual ao repasse", () => {
    const r = applyDiscounts([cabo], { type: "PERCENT", value: 100 });
    expect(r).toMatchObject({ total: 0, transfer: 18, gain: -18, loss: 18, belowTransfer: true, discountTotal: 40 });
  });

  it("desconto nunca passa do valor e arredonda ao centavo (qtd × preço = total)", () => {
    const r = applyDiscounts([{ productId: "x", quantity: 3, listPrice: 9.99, transferPrice: 4 }], {
      type: "PERCENT",
      value: 10,
    });
    expect(r.lines[0].unitPrice).toBe(8.99);
    expect(r.total).toBe(26.97);
    expect(applyDiscounts([cabo], { type: "AMOUNT", value: 999 }).total).toBe(0);
  });
});
