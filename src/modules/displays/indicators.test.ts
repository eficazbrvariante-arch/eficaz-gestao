import { describe, it, expect } from "vitest";
import { computeIndicators, movementTransfer, type IndicatorMovement } from "./indicators";

const base = { displayId: "d1", displayCode: "EXP-001", resellerName: "Ponto A", productId: "p1", productName: "Cabo" };
const move = (over: Partial<IndicatorMovement>): IndicatorMovement => ({
  ...base,
  type: "SOLD",
  quantity: 1,
  unitPrice: 20,
  transferPrice: 9,
  commissionAmount: null,
  costPrice: 6,
  currentCost: 7,
  ...over,
});
const empty = { received: 0, receivable: 0, stockAtCost: 0, displaysCost: 0, displaysCostInPeriod: 0, periodDays: 30 };

describe("indicadores da rede", () => {
  it("faturamento, repasse e lucro bruto descontam cancelamentos", () => {
    const r = computeIndicators({
      ...empty,
      movements: [move({ quantity: 3 }), move({ type: "SALE_CANCEL", quantity: 1 })],
      occurrences: [],
    });
    expect(r).toMatchObject({ revenue: 40, transfer: 18, cogs: 12, grossProfit: 6, units: 2, estimatedUnits: 0 });
  });

  it("movimento antigo sem custo usa o custo atual e conta como estimado; sem repasse deduz a comissão", () => {
    expect(movementTransfer({ unitPrice: 20, transferPrice: null, commissionAmount: 10, quantity: 2 })).toBe(15);
    const r = computeIndicators({
      ...empty,
      movements: [move({ quantity: 2, transferPrice: null, commissionAmount: 10, costPrice: null })],
      occurrences: [],
    });
    expect(r).toMatchObject({ transfer: 30, cogs: 14, grossProfit: 16, estimatedUnits: 2 });
  });

  it("custo zero na hora da venda usa o custo preenchido depois (Power Bank do Robson)", () => {
    const r = computeIndicators({
      ...empty,
      movements: [move({ unitPrice: 120, transferPrice: 105, costPrice: 0, currentCost: 58 })],
      occurrences: [],
    });
    expect(r).toMatchObject({ transfer: 105, cogs: 58, grossProfit: 47, estimatedUnits: 1 });
  });

  it("lucro líquido: perdas cobradas somam o resultado, absorvidas e expositores do período subtraem", () => {
    const r = computeIndicators({
      ...empty,
      displaysCostInPeriod: 100,
      movements: [move({ quantity: 10 })], // repasse 90, custo 60 → bruto 30
      occurrences: [
        { type: "LOST", displayId: "d1", quantity: 1, unitPrice: 20, chargedToReseller: true, chargedAmount: 9, costPrice: 6, currentCost: 6 },
        { type: "THEFT", displayId: "d1", quantity: 2, unitPrice: 20, chargedToReseller: false, chargedAmount: 0, costPrice: 6, currentCost: 6 },
        { type: "UNREGISTERED_SALE", displayId: "d1", quantity: 1, unitPrice: 20, chargedToReseller: true, chargedAmount: 20, costPrice: 6, currentCost: 6 },
        { type: "RETURNED", displayId: "d1", quantity: 1, unitPrice: 20, chargedToReseller: false, chargedAmount: 0, costPrice: 6, currentCost: 6 },
      ],
    });
    // 30 + (9 − 6) − 12 − 100
    expect(r.netProfit).toBe(-79);
    expect(r.absorbedLosses).toBe(12);
    expect(r.unregisteredUnits).toBe(1);
    expect(r.displays[0].losses).toBe(12);
  });

  it("capital, giro e retorno no ritmo do período", () => {
    const r = computeIndicators({
      ...empty,
      stockAtCost: 120,
      displaysCost: 180,
      movements: [move({ quantity: 10 })], // bruto 30 em 30 dias
      occurrences: [],
    });
    expect(r.capital).toBe(300);
    expect(r.turnover).toBe(0.5); // 60 / 120
    expect(r.paybackMonths).toBe(10); // 300 / 30
  });

  it("sem lucro não calcula retorno; ranking ordena por lucro bruto", () => {
    const r = computeIndicators({
      ...empty,
      movements: [
        move({ quantity: 1 }),
        move({ displayId: "d2", displayCode: "EXP-002", productId: "p2", productName: "Fone", quantity: 1, unitPrice: 40, transferPrice: 25, costPrice: 15 }),
      ],
      occurrences: [],
      displaysCostInPeriod: 1000,
    });
    expect(r.paybackMonths).toBeNull();
    expect(r.displays.map((d) => d.code)).toEqual(["EXP-002", "EXP-001"]);
    expect(r.products.map((p) => p.name)).toEqual(["Fone", "Cabo"]);
  });

  it("capital e retorno por ponto; ponto sem venda aparece no ranking", () => {
    const r = computeIndicators({
      ...empty,
      movements: [move({ quantity: 10 })], // d1: bruto 30 em 30 dias
      occurrences: [],
      displayCapital: [
        { displayId: "d1", code: "EXP-001", resellerName: "Ponto A", stockAtCost: 60, displayCost: 240 },
        { displayId: "d2", code: "EXP-002", resellerName: "Ponto B", stockAtCost: 50, displayCost: 0 },
      ],
    });
    const d1 = r.displays.find((d) => d.code === "EXP-001")!;
    expect(d1).toMatchObject({ capital: 300, paybackMonths: 10, units: 10 });
    const d2 = r.displays.find((d) => d.code === "EXP-002")!;
    expect(d2).toMatchObject({ capital: 50, paybackMonths: null, units: 0 });
  });
});
