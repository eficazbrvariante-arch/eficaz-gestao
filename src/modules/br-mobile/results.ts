import { round2 } from "@/modules/displays/transfer";
import { computeProfitability, estimateMachineFee, NO_RATES, type MachineRates } from "@/modules/finance/profitability";

/** Contas do resultado do BR Mobile. Usa custo: só o Administrador vê. */

/** Custo gravado na hora. Zero = produto sem custo preenchido: usa o de hoje. */
export function costOrCurrent(saved: unknown, current: unknown) {
  return Number(saved ?? 0) || Number(current ?? 0);
}

export type ResultLine = {
  saleId: string;
  resellerId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  transferPrice: number;
  costPrice: number;
  paymentMethod: string;
};
export type ResultLoss = { quantity: number; costPrice: number; charged: number };

type Totals = { sales: number; units: number; revenue: number; gain: number; cost: number; profit: number };

function totalsOf(lines: ResultLine[]): Totals {
  let units = 0, revenue = 0, gain = 0, cost = 0;
  for (const l of lines) {
    units += l.quantity;
    revenue += l.quantity * l.unitPrice;
    gain += l.quantity * (l.unitPrice - l.transferPrice);
    cost += l.quantity * l.costPrice;
  }
  return {
    sales: new Set(lines.map((l) => l.saleId)).size,
    units,
    revenue: round2(revenue),
    gain: round2(gain),
    cost: round2(cost),
    profit: round2(revenue - gain - cost),
  };
}

const ranked = <K>(groups: Map<K, ResultLine[]>) =>
  [...groups]
    .map(([key, lines]) => ({ key, name: lines[0].productName, ...totalsOf(lines) }))
    .sort((a, b) => b.revenue - a.revenue || b.units - a.units);

export function computeMobileResults(lines: ResultLine[], losses: ResultLoss[], rates: MachineRates = NO_RATES) {
  const totals = totalsOf(lines);
  const lostCost = round2(losses.reduce((acc, l) => acc + l.quantity * l.costPrice, 0));
  const lossesCharged = round2(losses.reduce((acc, l) => acc + l.charged, 0));
  const byMethod = [...Map.groupBy(lines, (l) => l.paymentMethod)].map(([paymentMethod, group]) => ({ paymentMethod, total: totalsOf(group).revenue }));
  const fees = estimateMachineFee("MOBILE", byMethod, rates);
  return {
    ...totals,
    fees,
    lostUnits: losses.reduce((acc, l) => acc + l.quantity, 0),
    lostCost,
    lossesCharged,
    /** Resultado após custos conhecidos (ver `finance/profitability.ts`). */
    finalProfit: computeProfitability({
      revenue: totals.revenue, commission: totals.gain, cost: totals.cost, fee: fees.fee, lossesCost: lostCost, lossesCharged,
    }).result,
    /** Unidades vendidas sem custo no cadastro: o resultado aparece maior do que é. */
    unitsWithoutCost: lines.filter((l) => l.costPrice <= 0).reduce((acc, l) => acc + l.quantity, 0),
    resellers: ranked(Map.groupBy(lines, (l) => l.resellerId)).map(({ key, ...r }) => ({ resellerId: key, ...r })),
    products: ranked(Map.groupBy(lines, (l) => l.productId)).map(({ key, ...p }) => ({ productId: key, ...p })),
  };
}
