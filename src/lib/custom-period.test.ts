import { describe, expect, it } from "vitest";
import { parseCustomPeriod, periodLabel, periodWhere } from "./custom-period";

describe("período por data", () => {
  it("aceita um dia só ou vários", () => {
    expect(parseCustomPeriod("2026-12-01", "2026-12-24")).toEqual({ from: "2026-12-01", to: "2026-12-24" });
    expect(parseCustomPeriod("2026-12-24", "2026-12-24")).not.toBeNull();
  });

  it.each([
    ["2026-12-24", "2026-12-01"],
    ["2026-12-01", undefined],
    ["2026-02-31", "2026-12-01"],
    ["2026-13-01", "2027-01-01"],
    [["2026-12-01"], "2026-12-24"],
  ])("recusa %s até %s", (from, to) => {
    expect(parseCustomPeriod(from, to)).toBeNull();
  });

  it("inclui o primeiro e o último dia inteiros, no horário da loja", () => {
    const where = periodWhere({ from: "2026-12-01", to: "2026-12-02" });
    expect(where?.gte.toISOString()).toBe("2026-12-01T03:00:00.000Z");
    expect(where?.lt.toISOString()).toBe("2026-12-03T03:00:00.000Z");
    expect(periodWhere(null)).toBeUndefined();
  });

  it("escreve as datas como dia/mês/ano", () => {
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-15" })).toBe("01/12/2026 a 15/12/2026");
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-01" })).toBe("01/12/2026");
  });
});
