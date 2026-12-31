import { round2 } from "./transfer";

/**
 * Posição financeira de um revendedor — fonte única dos números (cadastro,
 * alertas, bloqueio de reposição e portal). Cada real aparece em um lugar só:
 *   - mercadoria consignada: o que está nos expositores, pelo repasse;
 *   - repasse em aberto: vendas do PDV ainda sem acerto (a mercadoria já
 *     saiu do saldo do expositor quando a venda foi feita);
 *   - acertos pendentes: valor do acerto menos o que já foi pago (as vendas
 *     acertadas deixam de ser "repasse em aberto" no mesmo instante).
 */
export type SettlementBalance = {
  netAmount: number;
  paidAmount: number;
  dueDate: Date | null;
  paidAt: Date | null;
};

export function settlementOutstanding(s: Pick<SettlementBalance, "netAmount" | "paidAmount" | "paidAt">) {
  if (s.paidAt) return 0;
  return round2(Math.max(0, s.netAmount - s.paidAmount));
}

/** O que ele entregou além da parte da Eficaz BR neste acerto: saldo a favor dele. */
export function settlementCredit(s: Pick<SettlementBalance, "netAmount" | "paidAmount">) {
  return round2(Math.max(0, s.paidAmount - s.netAmount));
}

export function computeFinancialPosition(input: {
  consigned: number;
  openTransfer: number;
  /** Cartão das vendas sem acerto: já caiu na máquina da Eficaz BR. */
  card?: number;
  settlements: SettlementBalance[];
  creditLimit: number | null;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  let pendingSettlements = 0;
  let overdueAmount = 0;
  let overdueCount = 0;
  let nextDue: Date | null = null;
  // Saldo a favor dele, de acertos pagos a mais.
  const credit = round2(input.settlements.reduce((acc, s) => acc + settlementCredit(s), 0));
  for (const s of input.settlements) {
    const open = settlementOutstanding(s);
    if (open <= 0) continue;
    pendingSettlements += open;
    if (s.dueDate && s.dueDate.getTime() < now.getTime()) {
      overdueAmount += open;
      overdueCount += 1;
    } else if (s.dueDate && (!nextDue || s.dueDate < nextDue)) {
      nextDue = s.dueDate;
    }
  }
  const consigned = round2(input.consigned);
  const openTransfer = round2(input.openTransfer);
  pendingSettlements = round2(pendingSettlements);
  const card = round2(input.card ?? 0);
  // Mesma conta da ficha: o que ele deve não inclui o que já está com a loja.
  const owed = round2(Math.max(0, openTransfer + pendingSettlements - card - credit));
  const exposure = round2(consigned + owed);
  const creditLimit = input.creditLimit;
  return {
    consigned,
    openTransfer,
    pendingSettlements,
    /** Já com a Eficaz BR: cartão das vendas sem acerto e saldo a favor dele. */
    alreadyWithStore: round2(card + credit),
    /** O que ele deve em dinheiro agora (nunca negativo). */
    owed,
    overdueAmount: round2(overdueAmount),
    overdueCount,
    nextDue,
    /** Tudo o que está com o revendedor ou devido por ele. */
    exposure,
    creditLimit,
    available: creditLimit === null ? null : round2(creditLimit - exposure),
    overLimit: creditLimit !== null && exposure > creditLimit,
    /** 80% ou mais do limite usado. */
    nearLimit: creditLimit !== null && creditLimit > 0 && exposure >= creditLimit * 0.8,
    overdue: overdueCount > 0,
  };
}

export type FinancialPosition = ReturnType<typeof computeFinancialPosition>;

/** Motivo do bloqueio de reposição (nulo = liberado), conforme a configuração do revendedor. */
export function restockBlockReason(
  position: Pick<FinancialPosition, "overdue" | "overdueAmount" | "overLimit" | "exposure" | "creditLimit">,
  flags: { blockRestockWhenOverdue: boolean; blockRestockWhenOverLimit: boolean }
) {
  if (flags.blockRestockWhenOverdue && position.overdue) {
    return `acerto vencido em aberto (R$ ${position.overdueAmount.toFixed(2).replace(".", ",")})`;
  }
  if (flags.blockRestockWhenOverLimit && position.overLimit) {
    return `limite de crédito excedido (R$ ${position.exposure.toFixed(2).replace(".", ",")} de R$ ${(position.creditLimit ?? 0).toFixed(2).replace(".", ",")})`;
  }
  return null;
}

/** Vencimento de um acerto feito agora, pelo prazo do revendedor. */
export function dueDateFor(createdAt: Date, paymentTermDays: number) {
  return new Date(createdAt.getTime() + Math.max(0, paymentTermDays) * 24 * 60 * 60 * 1000);
}

/**
 * Saldo de um expositor com a Eficaz BR, para o destaque da tela do expositor.
 * Dinheiro e Pix ficam com o representante; débito e crédito passam na máquina
 * da Eficaz BR, então o cartão das vendas sem acerto abate do que ele paga.
 * `balance` negativo = a Eficaz BR é quem paga a diferença a ele.
 */
export function computeDisplayBalance(input: {
  openTransfer: number;
  /** Débito + crédito das vendas ainda sem acerto. */
  card: number;
  /** Acertos em aberto e os pagos a mais (saldo a favor dele). */
  settlements: SettlementBalance[];
  now?: Date;
}) {
  const position = computeFinancialPosition({
    consigned: 0,
    openTransfer: input.openTransfer,
    settlements: input.settlements,
    creditLimit: null,
    now: input.now,
  });
  const card = round2(input.card);
  const credit = round2(input.settlements.reduce((acc, s) => acc + settlementCredit(s), 0));
  const owedBeforeCredits = round2(position.openTransfer + position.pendingSettlements);
  return {
    openTransfer: position.openTransfer,
    pendingSettlements: position.pendingSettlements,
    overdueAmount: position.overdueAmount,
    card,
    credit,
    balance: round2(owedBeforeCredits - card - credit),
  };
}

export type DisplayBalance = ReturnType<typeof computeDisplayBalance>;
