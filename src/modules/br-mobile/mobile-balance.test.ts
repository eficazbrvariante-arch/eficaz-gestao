import { describe, expect, it } from "vitest";
import { computeMobileBalance } from "./mobile-balance";

const sale = (paymentMethod: string, total: number, transferTotal: number) => ({ paymentMethod, total, transferTotal });

describe("computeMobileBalance", () => {
  it("só dinheiro: entrega o repasse e fica com o ganho", () => {
    expect(computeMobileBalance([sale("CASH", 50, 30)])).toEqual({ cash: 50, machine: 0, gain: 20, losses: 0, previous: 0, due: 30 });
  });
  it("só Pix ou cartão: a loja paga o ganho dele", () => {
    expect(computeMobileBalance([sale("PIX", 50, 30), sale("DEBIT", 20, 15), sale("CREDIT", 10, 5)])).toEqual({
      cash: 0, machine: 80, gain: 30, losses: 0, previous: 0, due: -30,
    });
  });
  it("misturado: desconta do dinheiro o ganho de todas as vendas", () => {
    expect(computeMobileBalance([sale("CASH", 49.9, 25), sale("PIX", 49.9, 30)])).toEqual({
      cash: 49.9, machine: 49.9, gain: 44.8, losses: 0, previous: 0, due: 5.1,
    });
  });
  it("soma a perda cobrada e o que ficou do acerto passado, para os dois lados", () => {
    expect(computeMobileBalance([sale("PIX", 50, 30)], { losses: 9, previous: 15.5 }).due).toBe(4.5);
    expect(computeMobileBalance([], { previous: -10 }).due).toBe(-10);
  });
  it("sem vendas fica zerado", () => {
    expect(computeMobileBalance([])).toEqual({ cash: 0, machine: 0, gain: 0, losses: 0, previous: 0, due: 0 });
  });
});
