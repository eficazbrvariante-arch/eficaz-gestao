import { describe, expect, it } from "vitest";
import { salesPeriodsStart, summarizeSales, summarizeSalesPeriods, type SaleForPeriods } from "./sales-periods";

// 26/12/2026 22:30 na loja — já é dia 27 em UTC.
const now = new Date("2026-12-27T01:30:00Z");
const sale = (iso: string, total: number, paymentMethod: string, itemsCount = 1): SaleForPeriods => ({
  createdAt: new Date(iso),
  total,
  paymentMethod,
  itemsCount,
});

describe("summarizeSalesPeriods", () => {
  const sales = [
    sale("2026-12-26T00:00:00-03:00", 10.1, "CASH", 2), // primeiro instante de hoje
    sale("2026-12-26T22:00:00-03:00", 20.2, "PIX"),
    sale("2026-12-25T23:59:59-03:00", 30, "DEBIT"), // ontem
    sale("2026-12-24T00:00:00-03:00", 40, "CREDIT"), // primeiro instante dos 3 dias
    sale("2026-12-23T23:59:59-03:00", 50, "CASH"), // só nos 7 dias
    sale("2026-12-20T00:00:00-03:00", 60, "CASH"), // primeiro instante dos 7 dias
    sale("2026-12-19T23:59:59-03:00", 999, "CASH"), // fora
  ];
  const [today, three, seven] = summarizeSalesPeriods(sales, now);

  it("separa hoje, 3 e 7 dias pelo dia da loja, incluindo hoje", () => {
    expect(today).toMatchObject({ from: "2026-12-26", to: "2026-12-26", total: 30.3, sales: 2, items: 3 });
    expect(three).toMatchObject({ from: "2026-12-24", total: 100.3, sales: 4 });
    expect(seven).toMatchObject({ from: "2026-12-20", total: 210.3, sales: 6 });
  });

  it("divide por forma de pagamento e a soma bate com o total", () => {
    expect(seven.payments).toEqual([
      { method: "CASH", total: 120.1, sales: 3 },
      { method: "PIX", total: 20.2, sales: 1 },
      { method: "DEBIT", total: 30, sales: 1 },
      { method: "CREDIT", total: 40, sales: 1 },
    ]);
  });

  it("período escolhido por data inclui o primeiro e o último dia inteiros", () => {
    const r = summarizeSales(sales, { days: 0, label: "", from: "2026-12-20", to: "2026-12-24" });
    expect(r).toMatchObject({ total: 150, sales: 3 }); // 60 + 50 + 40
  });

  it("sem vendas mostra as quatro formas zeradas", () => {
    const [empty] = summarizeSalesPeriods([], now);
    expect(empty).toMatchObject({ total: 0, sales: 0 });
    expect(empty.payments).toHaveLength(4);
  });

  it("busca desde o começo do período mais longo", () => {
    expect(salesPeriodsStart(now).toISOString()).toBe("2026-12-20T03:00:00.000Z");
  });
});
