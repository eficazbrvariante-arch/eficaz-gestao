/**
 * Conta única entre a Eficaz BR e quem vende (representante de expositor ou
 * motoboy). Fichas, portais, acertos, limites e indicadores passam por aqui.
 *
 * O que muda entre os dois é só com quem o dinheiro da venda ficou:
 *   - expositor (DISPLAY): dinheiro e Pix com ele; cartão com a Eficaz BR;
 *   - motoboy (MOBILE): só dinheiro com ele; Pix e cartão com a Eficaz BR.
 *
 * Saldo = em posse − comissão + perdas cobradas − repasses feitos
 *         + comissões já pagas + saldo anterior.
 * Positivo: ele repassa. Negativo: a Eficaz BR paga a ele.
 * A taxa da maquininha é da Eficaz BR e nunca entra nesta conta.
 */
export type PartnerChannel = "DISPLAY" | "MOBILE";
export type PartnerSale = { paymentMethod: string; total: number; transferTotal: number };

const HELD_BY_PARTNER: Record<PartnerChannel, readonly string[]> = {
  DISPLAY: ["CASH", "PIX"],
  MOBILE: ["CASH"],
};

/** O dinheiro desta venda ficou com quem vendeu? */
export const isHeldByPartner = (channel: PartnerChannel, paymentMethod: string) =>
  HELD_BY_PARTNER[channel].includes(paymentMethod);

// Centavos inteiros: somar muitas vendas não acumula erro de casa decimal.
const cents = (value: number) => Math.round((value + Number.EPSILON) * 100);
const reais = (value: number) => (value === 0 ? 0 : value / 100);

export function computePartnerBalance(
  channel: PartnerChannel,
  sales: PartnerSale[],
  extra: {
    /** O que ficou de acertos anteriores: positivo = ele deve; negativo = a loja deve. */
    previous?: number;
    /** Perdas cobradas dele. */
    losses?: number;
    /** Repasses que ele já fez. */
    transfersMade?: number;
    /** Comissão que a Eficaz BR já pagou a ele. */
    commissionsPaid?: number;
  } = {}
) {
  let held = 0;
  let receivedByStore = 0;
  let storeShare = 0;
  for (const sale of sales) {
    if (isHeldByPartner(channel, sale.paymentMethod)) held += cents(sale.total);
    else receivedByStore += cents(sale.total);
    storeShare += cents(sale.transferTotal);
  }
  const totalSold = held + receivedByStore;
  const commission = totalSold - storeShare;
  const [previous, losses, transfersMade, commissionsPaid] = [
    extra.previous, extra.losses, extra.transfersMade, extra.commissionsPaid,
  ].map((value) => cents(value ?? 0));
  const balance = held - commission + losses - transfersMade + commissionsPaid + previous;
  return {
    totalSold: reais(totalSold),
    commission: reais(commission),
    storeShare: reais(storeShare),
    receivedByStore: reais(receivedByStore),
    heldByPartner: reais(held),
    previous: reais(previous),
    losses: reais(losses),
    transfersMade: reais(transfersMade),
    commissionsPaid: reais(commissionsPaid),
    balance: reais(balance),
    /** Ele precisa repassar. */
    toTransfer: reais(Math.max(0, balance)),
    /** A Eficaz BR precisa pagar a ele. */
    toPay: reais(Math.max(0, -balance)),
  };
}
export type PartnerBalance = ReturnType<typeof computePartnerBalance>;
