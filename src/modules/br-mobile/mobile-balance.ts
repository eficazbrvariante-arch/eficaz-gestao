import { computePartnerBalance, type PartnerSale } from "@/modules/finance/partner-balance";

/**
 * Conta do motoboy com a loja, com os nomes usados nas telas dele. A regra está
 * em `computePartnerBalance`: Pix, débito e crédito passam na maquininha da
 * Eficaz BR; só o dinheiro fica com ele. `due` negativo = a loja paga a ele.
 */
export function computeMobileBalance(sales: PartnerSale[], { losses = 0, previous = 0 }: { losses?: number; previous?: number } = {}) {
  const b = computePartnerBalance("MOBILE", sales, { losses, previous });
  return { cash: b.heldByPartner, machine: b.receivedByStore, gain: b.commission, losses: b.losses, previous: b.previous, due: b.balance };
}
export type MobileBalance = ReturnType<typeof computeMobileBalance>;
