import { round2 } from "@/modules/displays/transfer";
import { isHeldByPartner, type PartnerChannel } from "./partner-balance";

/**
 * Rentabilidade das vendas da rede. A ordem é sempre a mesma:
 *   vendido − ganho de quem vendeu = parte da Eficaz BR
 *   parte da Eficaz BR − custo da mercadoria = margem antes das taxas
 *   margem − taxas da maquininha − perdas + cobrado das perdas
 *     = resultado após custos conhecidos
 * Não é lucro líquido: aluguel, salários e impostos não entram aqui.
 */
export type MachineRates = { pix: number | null; debit: number | null; credit: number | null };
export const NO_RATES: MachineRates = { pix: null, debit: null, credit: null };

const METHODS = [
  { key: "PIX", rate: "pix", label: "Pix" },
  { key: "DEBIT", rate: "debit", label: "débito" },
  { key: "CREDIT", rate: "credit", label: "crédito" },
] as const;

/**
 * Taxa estimada da maquininha, sobre o valor inteiro da venda: ela é sempre da
 * Eficaz BR e nunca sai do ganho de quem vendeu. Só conta o que passou na
 * máquina da loja (o Pix do expositor cai na chave dele). Forma sem taxa
 * cadastrada não vira zero escondido: aparece em `missing`.
 */
export function estimateMachineFee(channel: PartnerChannel, totals: { paymentMethod: string; total: number }[], rates: MachineRates) {
  let fee = 0;
  const missing: string[] = [];
  for (const { key, rate, label } of METHODS) {
    if (isHeldByPartner(channel, key)) continue;
    const total = totals.filter((t) => t.paymentMethod === key).reduce((acc, t) => acc + t.total, 0);
    if (total <= 0) continue;
    const percent = rates[rate];
    if (percent === null) missing.push(label);
    else fee += round2((total * percent) / 100);
  }
  return { fee: round2(fee), missing };
}

export function computeProfitability(input: { revenue: number; commission: number; cost: number; fee: number; lossesCost?: number; lossesCharged?: number }) {
  const storeShare = round2(input.revenue - input.commission);
  const margin = round2(storeShare - input.cost);
  return {
    storeShare,
    /** Margem antes das taxas. */
    margin,
    /** Resultado após custos conhecidos. */
    result: round2(margin - input.fee - (input.lossesCost ?? 0) + (input.lossesCharged ?? 0)),
  };
}
