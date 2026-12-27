import { describe, expect, it } from "vitest";
import { resolveExchangeOrigins, warrantyEndISO, type CreditSaleItem, type ExchangeRecord } from "./exchange-origin";

const at = (iso: string) => new Date(`${iso}:00-03:00`);
const exchange = (n: number, bought: string, reported: string, extra: Partial<ExchangeRecord> = {}): ExchangeRecord => ({
  saleItemId: `i${n}`,
  productId: "cabo",
  quantity: 1,
  reportedAt: at(reported),
  sale: { id: `s${n}`, number: n, createdAt: at(bought) },
  ...extra,
});
const item = (n: number, created: string, extra: Partial<CreditSaleItem> = {}): CreditSaleItem => ({
  saleItemId: `i${n}`,
  productId: "cabo",
  quantity: 1,
  createdAt: at(created),
  ...extra,
});

describe("resolveExchangeOrigins", () => {
  it("liga a venda nova à compra original", () => {
    const origins = resolveExchangeOrigins([exchange(1, "2026-12-16T10:00", "2026-12-26T10:00")], [item(2, "2026-12-26T10:05")]);
    expect(origins.get("i2")).toMatchObject([{ sale: { number: 1 }, quantity: 1 }]);
  });

  it("trocas seguidas apontam sempre para a primeira compra", () => {
    const origins = resolveExchangeOrigins(
      [
        exchange(3, "2027-01-10T10:05", "2027-02-01T10:00"),
        exchange(1, "2026-12-16T10:00", "2026-12-26T10:00"),
        exchange(2, "2026-12-26T10:05", "2027-01-10T10:00"),
      ],
      [item(2, "2026-12-26T10:05"), item(3, "2027-01-10T10:05"), item(4, "2027-02-01T10:05")]
    );
    for (const id of ["i2", "i3", "i4"]) expect(origins.get(id)?.[0].sale.number).toBe(1);
  });

  it("não liga produto diferente, venda anterior à troca nem venda muito depois", () => {
    const origins = resolveExchangeOrigins(
      [exchange(1, "2026-12-16T10:00", "2026-12-26T10:00")],
      [
        item(2, "2026-12-26T10:05", { productId: "capa" }),
        item(3, "2026-12-26T09:00"),
        item(4, "2027-02-10T10:00"),
      ]
    );
    expect(origins.size).toBe(0);
  });

  it("só as unidades trocadas herdam a data; as demais são compra nova", () => {
    const origins = resolveExchangeOrigins(
      [exchange(1, "2026-12-16T10:00", "2026-12-26T10:00")],
      [item(2, "2026-12-26T10:05", { quantity: 3 }), item(3, "2026-12-27T10:00")]
    );
    expect(origins.get("i2")).toMatchObject([{ quantity: 1 }]);
    expect(origins.has("i3")).toBe(false);
  });
});

describe("warrantyEndISO", () => {
  it("soma 3 meses no dia da loja", () => {
    expect(warrantyEndISO(at("2026-12-16T10:00"))).toBe("2027-03-16");
    expect(warrantyEndISO(at("2026-09-30T23:30"))).toBe("2026-12-30");
  });
  it("em mês mais curto vale o último dia", () => {
    expect(warrantyEndISO(at("2026-11-30T10:00"))).toBe("2027-02-28");
  });
});
