import { describe, expect, it } from "vitest";
import { computeMobileResults, costOrCurrent, type ResultLine } from "./results";

const line = (over: Partial<ResultLine>): ResultLine => ({
  saleId: "v1", resellerId: "a", productId: "cabo", productName: "Cabo", quantity: 1, unitPrice: 50, transferPrice: 30, costPrice: 10, paymentMethod: "CASH", ...over,
});

describe("computeMobileResults", () => {
  it("lucro = vendido − ganho dele − custo, e conta a venda uma vez só", () => {
    const r = computeMobileResults([line({ quantity: 2 }), line({ productId: "pb", productName: "Power bank" })], []);
    expect(r).toMatchObject({ sales: 1, units: 3, revenue: 150, gain: 60, cost: 30, profit: 60, finalProfit: 60, unitsWithoutCost: 0 });
  });
  it("perda tira o custo e soma o que foi cobrado", () => {
    const r = computeMobileResults([line({})], [{ quantity: 1, costPrice: 10, charged: 30 }, { quantity: 2, costPrice: 10, charged: 0 }]);
    expect(r).toMatchObject({ profit: 20, lostUnits: 3, lostCost: 30, lossesCharged: 30, finalProfit: 20 });
  });
  it("ranking por valor vendido e aviso de produto sem custo", () => {
    const r = computeMobileResults([line({}), line({ saleId: "v2", resellerId: "b", quantity: 3, costPrice: 0 })], []);
    expect(r.resellers.map((x) => [x.resellerId, x.revenue])).toEqual([["b", 150], ["a", 50]]);
    expect(r.unitsWithoutCost).toBe(3);
  });
  it("custo zero na hora da venda usa o custo preenchido depois", () => {
    expect([costOrCurrent(0, 58), costOrCurrent(null, 58), costOrCurrent(10, 58), costOrCurrent(0, null)]).toEqual([58, 58, 10, 0]);
  });
  it("sem vendas fica zerado", () => {
    expect(computeMobileResults([], [])).toMatchObject({ sales: 0, revenue: 0, finalProfit: 0, resellers: [], products: [] });
  });
});
