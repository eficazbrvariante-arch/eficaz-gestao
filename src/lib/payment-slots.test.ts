import { describe, expect, it } from "vitest";
import { storeCreditToApply } from "./payment-slots";

describe("storeCreditToApply", () => {
  it.each([
    ["crédito menor que o total entra inteiro", 15, 40, 15],
    ["crédito maior que o total para no total", 55, 40, 40],
    ["carrinho vazio não usa crédito", 15, 0, 0],
    ["cliente sem crédito", 0, 40, 0],
  ])("%s", (_name, balance, total, expected) => {
    expect(storeCreditToApply(balance, total)).toBe(expected);
  });
});
