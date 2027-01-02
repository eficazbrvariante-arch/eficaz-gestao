import { describe, expect, it } from "vitest";
import { computeSettlementTotals, suggestTransport } from "./settlement-totals";

describe("passagem sugerida", () => {
  it("R$ 10 por dia trabalhado; dia sem horas não conta", () => {
    expect(suggestTransport([{ workedMinutes: 480 }, { workedMinutes: 0 }, { workedMinutes: 15 }])).toEqual({
      days: 2,
      amount: 20,
    });
    expect(suggestTransport([])).toEqual({ days: 0, amount: 0 });
  });
});

const base = {
  hours: 100,
  commission: 50,
  transport: 10,
  previousCredits: 0,
  debts: 40,
  includeDeductions: true,
  settleRemainder: false,
};

describe("total do pagamento único", () => {
  it("soma horas, comissão e passagem e tira os descontos", () => {
    expect(computeSettlementTotals(base)).toEqual({ credits: 160, debts: 40, deducted: 40, net: 120, remainingDebt: 0 });
  });

  it("descontos desmarcados não entram na conta", () => {
    expect(computeSettlementTotals({ ...base, includeDeductions: false })).toMatchObject({ net: 160, deducted: 0 });
  });

  it("dívida maior: desconta até zerar e guarda o resto", () => {
    expect(computeSettlementTotals({ ...base, debts: 200 })).toMatchObject({ net: 0, deducted: 160, remainingDebt: 40 });
  });

  it("dívida maior com a diferença paga: quita tudo", () => {
    expect(computeSettlementTotals({ ...base, debts: 200, settleRemainder: true })).toMatchObject({
      net: -40,
      deducted: 200,
      remainingDebt: 0,
    });
  });
});
