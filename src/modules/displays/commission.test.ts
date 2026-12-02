import { describe, it, expect } from "vitest";
import {
  formatCommissionRule,
  lineCommission,
  resellerGeneralRule,
  resolveCommissionRule,
} from "./commission";

describe("comissão do revendedor", () => {
  it("% sobre o valor vendido da linha", () => {
    expect(lineCommission({ type: "PERCENT", value: 20 }, 19.9, 3)).toBeCloseTo(11.94, 2);
  });

  it("R$ fixo por unidade vendida", () => {
    expect(lineCommission({ type: "FIXED", value: 5 }, 30, 2)).toBe(10);
  });

  it("valor fixo nunca passa do valor vendido da linha", () => {
    expect(lineCommission({ type: "FIXED", value: 50 }, 18, 2)).toBe(36);
  });

  it("nada vendido ou regra zerada não gera comissão", () => {
    expect(lineCommission({ type: "PERCENT", value: 20 }, 19.9, 0)).toBe(0);
    expect(lineCommission({ type: "FIXED", value: 0 }, 19.9, 2)).toBe(0);
  });

  it("prioridade: combinada com o revendedor → padrão do produto → geral", () => {
    const reseller = { type: "PERCENT" as const, value: 20 };
    const def = { type: "FIXED" as const, value: 5 };
    const mine = { type: "PERCENT" as const, value: 10 };
    expect(resolveCommissionRule({ resellerProduct: mine, defaultProduct: def, reseller })).toEqual({
      rule: mine,
      source: "RESELLER_PRODUCT",
    });
    expect(resolveCommissionRule({ resellerProduct: null, defaultProduct: def, reseller }).source).toBe(
      "DEFAULT_PRODUCT"
    );
    expect(resolveCommissionRule({ resellerProduct: null, defaultProduct: null, reseller }).rule).toBe(reseller);
  });

  it("regra geral vem do tipo escolhido no cadastro", () => {
    const base = { commissionPercent: 20, commissionFixed: 3 };
    expect(resellerGeneralRule({ ...base, commissionType: "PERCENT" })).toEqual({ type: "PERCENT", value: 20 });
    expect(resellerGeneralRule({ ...base, commissionType: "FIXED" })).toEqual({ type: "FIXED", value: 3 });
    expect(resellerGeneralRule(null)).toEqual({ type: "PERCENT", value: 0 });
  });

  it("formata para a tela", () => {
    expect(formatCommissionRule({ type: "PERCENT", value: 12.5 })).toBe("12,5%");
    expect(formatCommissionRule({ type: "FIXED", value: 5 })).toMatch(/R\$\s?5,00\/un\./);
  });
});
