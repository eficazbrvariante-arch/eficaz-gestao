import { describe, it, expect } from "vitest";
import { pinSchema, resellerSaleSchema } from "@/lib/validations/display";
import { gainMargin, parseMoneyInput, resolveTransferPrice, summarizeLines, unitGain } from "./transfer";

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
