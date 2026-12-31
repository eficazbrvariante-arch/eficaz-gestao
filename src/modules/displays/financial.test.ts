import { describe, expect, it } from "vitest";
import { computeDisplayBalance, computeFinancialPosition, dueDateFor, restockBlockReason, settlementOutstanding } from "./financial";

const now = new Date("2026-12-07T15:00:00Z");
const day = 24 * 60 * 60 * 1000;

describe("settlementOutstanding", () => {
  it("valor menos pagamentos; quitado = 0", () => {
    expect(settlementOutstanding({ netAmount: 100, paidAmount: 30, paidAt: null })).toBe(70);
    expect(settlementOutstanding({ netAmount: 100, paidAmount: 100, paidAt: now })).toBe(0);
  });
});

describe("computeFinancialPosition", () => {
  const settlements = [
    { netAmount: 100, paidAmount: 40, dueDate: new Date(now.getTime() - 2 * day), paidAt: null }, // vencido: 60
    { netAmount: 50, paidAmount: 0, dueDate: new Date(now.getTime() + 3 * day), paidAt: null }, // a vencer: 50
    { netAmount: 80, paidAmount: 80, dueDate: new Date(now.getTime() - 9 * day), paidAt: now }, // quitado
  ];

  it("soma cada valor uma vez só", () => {
    const p = computeFinancialPosition({ consigned: 300, openTransfer: 45, settlements, creditLimit: 500, now });
    expect(p).toMatchObject({
      consigned: 300,
      openTransfer: 45,
      pendingSettlements: 110,
      overdueAmount: 60,
      overdueCount: 1,
      exposure: 455,
      available: 45,
      overLimit: false,
      nearLimit: true,
      overdue: true,
    });
    expect(p.nextDue?.getTime()).toBe(now.getTime() + 3 * day);
  });

  it("o cartão que já caiu na loja e o saldo a favor dele não gastam o limite", () => {
    // Vendido 235, parte da Eficaz BR 188, cartão 145: ele deve 43.
    const p = computeFinancialPosition({ consigned: 100, openTransfer: 188, card: 145, settlements: [], creditLimit: 150, now });
    expect(p).toMatchObject({ owed: 43, alreadyWithStore: 145, exposure: 143, available: 7, overLimit: false });
    const paidAhead = [{ netAmount: 188, paidAmount: 200, dueDate: null, paidAt: now }];
    expect(computeFinancialPosition({ consigned: 100, openTransfer: 40, settlements: paidAhead, creditLimit: null, now }).owed).toBe(28);
    // Saldo a favor dele não aumenta o limite da mercadoria.
    expect(computeFinancialPosition({ consigned: 100, openTransfer: 0, settlements: paidAhead, creditLimit: null, now })).toMatchObject({ owed: 0, exposure: 100 });
  });

  it("sem limite: nunca excede", () => {
    const p = computeFinancialPosition({ consigned: 10_000, openTransfer: 0, settlements: [], creditLimit: null, now });
    expect(p).toMatchObject({ overLimit: false, available: null, overdue: false });
  });

  it("limite excedido", () => {
    expect(computeFinancialPosition({ consigned: 600, openTransfer: 0, settlements: [], creditLimit: 500, now }).overLimit).toBe(
      true
    );
  });
});

describe("restockBlockReason", () => {
  const position = { overdue: true, overdueAmount: 60, overLimit: true, exposure: 600, creditLimit: 500 };

  it("só bloqueia o que estiver ligado no cadastro", () => {
    expect(restockBlockReason(position, { blockRestockWhenOverdue: false, blockRestockWhenOverLimit: false })).toBeNull();
    expect(restockBlockReason(position, { blockRestockWhenOverdue: true, blockRestockWhenOverLimit: false })).toContain(
      "vencido"
    );
    expect(restockBlockReason(position, { blockRestockWhenOverdue: false, blockRestockWhenOverLimit: true })).toContain(
      "limite"
    );
  });

  it("em dia e dentro do limite: liberado", () => {
    expect(
      restockBlockReason(
        { overdue: false, overdueAmount: 0, overLimit: false, exposure: 10, creditLimit: 500 },
        { blockRestockWhenOverdue: true, blockRestockWhenOverLimit: true }
      )
    ).toBeNull();
  });
});

describe("dueDateFor", () => {
  it("data do acerto + prazo", () => {
    expect(dueDateFor(now, 7).getTime()).toBe(now.getTime() + 7 * day);
  });
});

describe("computeDisplayBalance", () => {
  it("desconta o cartão que passou na máquina da Eficaz BR", () => {
    expect(computeDisplayBalance({ openTransfer: 350, card: 200, settlements: [] }).balance).toBe(150);
  });

  it("fica negativo quando o cartão passa da parte da Eficaz BR", () => {
    expect(computeDisplayBalance({ openTransfer: 350, card: 400, settlements: [] }).balance).toBe(-50);
  });

  it("soma o que falta dos acertos e separa o vencido", () => {
    const now = new Date("2026-12-26T12:00:00Z");
    const result = computeDisplayBalance({
      openTransfer: 100,
      card: 30.1,
      now,
      settlements: [
        { netAmount: 80, paidAmount: 20, dueDate: new Date("2026-12-20T12:00:00Z"), paidAt: null },
        { netAmount: 40, paidAmount: 0, dueDate: new Date("2026-12-30T12:00:00Z"), paidAt: null },
        { netAmount: 90, paidAmount: 90, dueDate: null, paidAt: now },
      ],
    });
    expect(result).toMatchObject({ pendingSettlements: 100, overdueAmount: 60, balance: 169.9 });
  });

  it("o que ele entregou a mais abate das próximas vendas", () => {
    const paid = { netAmount: 188, paidAmount: 200, dueDate: null, paidAt: new Date() };
    expect(computeDisplayBalance({ openTransfer: 0, card: 0, settlements: [paid] })).toMatchObject({ credit: 12, balance: -12 });
    expect(computeDisplayBalance({ openTransfer: 50, card: 0, settlements: [paid] }).balance).toBe(38);
  });
});
