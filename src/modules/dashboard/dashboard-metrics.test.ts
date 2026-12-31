import { describe, expect, it } from "vitest";
import {
  bucketSalesByHour,
  dashboardWindows,
  percentChange,
  resolveDashboardPeriod,
} from "./dashboard-metrics";

// 25/12/2026 10:30 em Brasília.
const NOW = new Date("2026-12-25T13:30:00Z");

describe("dashboardWindows", () => {
  it("hoje: compara com ontem só até o mesmo horário", () => {
    const { current, previous, label } = dashboardWindows(1, NOW);
    expect(current.start.toISOString()).toBe("2026-12-25T03:00:00.000Z");
    expect(current.end.toISOString()).toBe("2026-12-26T03:00:00.000Z");
    expect(previous.start.toISOString()).toBe("2026-12-24T03:00:00.000Z");
    expect(previous.end.toISOString()).toBe("2026-12-24T13:30:00.000Z");
    expect(label).toBe("25/12/2026");
  });

  it("7 dias: conta hoje e compara com os 7 dias anteriores, sem sobrepor", () => {
    const { current, previous, label } = dashboardWindows(7, NOW);
    expect(current.start.toISOString()).toBe("2026-12-19T03:00:00.000Z");
    expect(previous.start.toISOString()).toBe("2026-12-12T03:00:00.000Z");
    expect(previous.end.getTime()).toBeLessThan(current.start.getTime());
    expect(label).toBe("19/12/2026 a 25/12/2026");
  });

  it("período já encerrado compara com os mesmos dias antes, inteiros", () => {
    const { current, previous, days, label } = dashboardWindows({ from: "2026-12-01", to: "2026-12-10" }, NOW);
    expect([current.start, current.end].map((d) => d.toISOString())).toEqual(["2026-12-01T03:00:00.000Z", "2026-12-11T03:00:00.000Z"]);
    expect([previous.start, previous.end].map((d) => d.toISOString())).toEqual(["2026-11-21T03:00:00.000Z", "2026-12-01T03:00:00.000Z"]);
    expect([days, label]).toEqual([10, "01/12/2026 a 10/12/2026"]);
  });

  it("depois das 21h (já é outro dia em UTC) continua no dia da loja", () => {
    const { current } = dashboardWindows(1, new Date("2026-12-26T01:00:00Z"));
    expect(current.start.toISOString()).toBe("2026-12-25T03:00:00.000Z");
  });
});

describe("percentChange", () => {
  it.each([
    [112, 100, 12],
    [50, 100, -50],
    [0, 100, -100],
    [100, 0, null],
    [0, 0, null],
  ])("%s contra %s = %s", (current, previous, expected) => {
    expect(percentChange(current, previous)).toBe(expected);
  });
});

describe("bucketSalesByHour", () => {
  it("sem vendas mostra 8h às 18h zeradas", () => {
    const buckets = bucketSalesByHour([]);
    expect(buckets.map((b) => b.hour)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(buckets.every((b) => b.total === 0 && b.count === 0)).toBe(true);
  });

  it("agrupa pela hora de Brasília e estica o eixo para venda fora do horário", () => {
    const buckets = bucketSalesByHour([
      { createdAt: new Date("2026-12-25T13:05:00Z"), total: 0.1 },
      { createdAt: new Date("2026-12-25T13:55:00Z"), total: 0.2 },
      { createdAt: new Date("2026-12-26T00:10:00Z"), total: 50 },
    ]);
    expect(buckets.find((b) => b.hour === 10)).toEqual({ hour: 10, total: 0.3, count: 2 });
    expect(buckets.at(-1)).toEqual({ hour: 21, total: 50, count: 1 });
  });
});

describe("resolveDashboardPeriod", () => {
  it.each([
    ["7", 7],
    ["30", 30],
    ["hoje", 1],
    [undefined, 1],
    ["999", 1],
  ])("periodo=%s → %s dia(s)", (param, days) => {
    expect(resolveDashboardPeriod(param).days).toBe(days);
  });
});
