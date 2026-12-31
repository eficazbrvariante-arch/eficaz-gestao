import { round2 } from "@/modules/displays/transfer";

/**
 * Conta do motoboy com a loja. Pix e cartão passam na maquininha da Eficaz BR
 * e caem na conta dela; só o dinheiro fica com ele. Então:
 * dinheiro que está com ele − ganho dele em todas as vendas = o que entrega.
 * Entram também as perdas cobradas dele e o que ficou do último acerto.
 * `due` negativo = a loja é quem paga a ele.
 */
export function computeMobileBalance(
  sales: { paymentMethod: string; total: number; transferTotal: number }[],
  { losses = 0, previous = 0 }: { losses?: number; previous?: number } = {}
) {
  let cash = 0;
  let machine = 0;
  let gain = 0;
  for (const sale of sales) {
    if (sale.paymentMethod === "CASH") cash += sale.total;
    else machine += sale.total;
    gain += sale.total - sale.transferTotal;
  }
  return { cash: round2(cash), machine: round2(machine), gain: round2(gain), losses: round2(losses), previous: round2(previous), due: round2(cash - gain + losses + previous) };
}
export type MobileBalance = ReturnType<typeof computeMobileBalance>;
