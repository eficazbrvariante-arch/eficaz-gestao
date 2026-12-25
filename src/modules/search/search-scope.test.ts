import { describe, expect, it } from "vitest";
import { contactVariants, parseRecordNumber, searchScopeForRole } from "./search-scope";

describe("searchScopeForRole", () => {
  it("vendedor consulta produto, mas não abre o cadastro", () => {
    expect(searchScopeForRole("SELLER")).toMatchObject({ products: true, openProducts: false, sales: true });
  });
  it("estoquista não acha venda, pedido nem OS", () => {
    expect(searchScopeForRole("STOCKIST")).toEqual({
      products: true,
      openProducts: true,
      customers: true,
      sales: false,
      orders: false,
      repairs: false,
    });
  });
  it("colaborador de estoque não acha nada", () => {
    expect(Object.values(searchScopeForRole("STOCK_COLLABORATOR")).some(Boolean)).toBe(false);
  });
});

describe("parseRecordNumber", () => {
  it.each([
    ["123", 123],
    ["#8710", 8710],
    [" 42 ", 42],
    ["7891234567895", null],
    ["12a", null],
    ["", null],
  ])("%s → %s", (term, expected) => {
    expect(parseRecordNumber(term)).toBe(expected);
  });
});

describe("contactVariants", () => {
  it("11 dígitos viram CPF e celular com pontuação", () => {
    expect(contactVariants("47988880000")).toEqual(["47988880000", "479.888.800-00", "98888-0000"]);
  });
  it("nome não é alterado", () => {
    expect(contactVariants("Maria 2")).toEqual(["Maria 2"]);
  });
});
