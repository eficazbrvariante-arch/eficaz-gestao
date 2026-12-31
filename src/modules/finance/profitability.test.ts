import { describe, expect, it } from "vitest";
import { computeProfitability, estimateMachineFee, NO_RATES } from "./profitability";

const rates = { pix: 1, debit: 2, credit: 3 };

describe("rentabilidade", () => {
  it("balança: venda 45, comissão 10, custo 14 → 35 da Eficaz, margem 21, com taxa de 3% sobra 19,65", () => {
    const { fee } = estimateMachineFee("MOBILE", [{ paymentMethod: "CREDIT", total: 45 }], rates);
    expect(fee).toBe(1.35);
    expect(computeProfitability({ revenue: 45, commission: 10, cost: 14, fee })).toEqual({ storeShare: 35, margin: 21, result: 19.65 });
    expect(computeProfitability({ revenue: 45, commission: 10, cost: 14, fee: 0 }).result).toBe(21);
  });
  it("só paga taxa o que passa na máquina da Eficaz BR", () => {
    const totals = [["CASH", 100], ["PIX", 100], ["DEBIT", 100], ["CREDIT", 100]].map(([paymentMethod, total]) => ({ paymentMethod: String(paymentMethod), total: Number(total) }));
    expect(estimateMachineFee("MOBILE", totals, rates).fee).toBe(6); // Pix, débito e crédito
    expect(estimateMachineFee("DISPLAY", totals, rates).fee).toBe(5); // o Pix do expositor cai na chave dele
  });
  it("taxa não cadastrada é avisada, não vira zero escondido", () => {
    const totals = [{ paymentMethod: "PIX", total: 50 }, { paymentMethod: "CREDIT", total: 50 }];
    expect(estimateMachineFee("MOBILE", totals, NO_RATES)).toEqual({ fee: 0, missing: ["Pix", "crédito"] });
    expect(estimateMachineFee("MOBILE", totals, { ...rates, pix: null })).toEqual({ fee: 1.5, missing: ["Pix"] });
    expect(estimateMachineFee("DISPLAY", totals, { ...NO_RATES, credit: 0 })).toEqual({ fee: 0, missing: [] });
  });
  it("perda tira o custo e soma o que foi cobrado", () => {
    expect(computeProfitability({ revenue: 100, commission: 20, cost: 30, fee: 2, lossesCost: 14, lossesCharged: 10 }).result).toBe(44);
  });
});
