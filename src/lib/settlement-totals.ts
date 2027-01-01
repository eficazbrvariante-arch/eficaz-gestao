const round2 = (value: number) => Math.round(value * 100) / 100;

export type SettlementTotals = { credits: number; debts: number; deducted: number; net: number; remainingDebt: number };

/** Conta do painel — a mesma na tela e no servidor. */
export function computeSettlementTotals(input: {
  hours: number;
  commission: number;
  transport: number;
  previousCredits: number;
  debts: number;
  includeDeductions: boolean;
  settleRemainder: boolean;
}): SettlementTotals {
  const credits = round2(input.hours + input.commission + input.transport + input.previousCredits);
  const debts = input.includeDeductions ? round2(input.debts) : 0;
  const deducted = input.settleRemainder ? debts : Math.min(credits, debts);
  return { credits, debts, deducted, net: round2(credits - deducted), remainingDebt: round2(debts - deducted) };
}
