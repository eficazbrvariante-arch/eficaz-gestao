import { estimateMachineFee, NO_RATES, type MachineRates } from "@/modules/finance/profitability";
import { round2 } from "./transfer";
import { isLoss, type OccurrenceType } from "./occurrences";

/**
 * Indicadores gerenciais da rede de expositores (só Admin — usa custo).
 *
 * Definições (as mesmas mostradas na tela):
 *   - Faturamento: vendido ao consumidor nos pontos (preço de venda), vendas
 *     do PDV e vendas não registradas, menos cancelamentos.
 *   - Repasse: o que o ponto deve à Eficaz BR por essas vendas (receita da
 *     Eficaz BR). Recebido = pagamentos de acertos no período; a receber =
 *     saldo de hoje.
 *   - Margem antes das taxas (`grossProfit`) = repasse − custo da mercadoria vendida. Movimentos antigos
 *     sem custo gravado usam o custo atual do produto ("estimado").
 *   - Resultado após custos conhecidos (`netProfit`) = margem − taxa estimada
 *     da maquininha + resultado das perdas cobradas (cobrado − custo) − custo das perdas absorvidas − custo dos expositores
 *     cadastrados no período.
 */

export type IndicatorMovement = {
  type: "SOLD" | "SALE_CANCEL";
  displayId: string;
  displayCode: string;
  resellerName: string | null;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  /** Repasse por unidade; nulo em movimentos antigos (modelo de comissão). */
  transferPrice: number | null;
  /** Comissão/ganho da linha inteira (para deduzir o repasse antigo). */
  commissionAmount: number | null;
  /** Custo gravado no movimento; nulo = usar `currentCost` (estimado). */
  costPrice: number | null;
  currentCost: number;
};

export type IndicatorOccurrence = {
  type: OccurrenceType;
  displayId: string;
  quantity: number;
  unitPrice: number;
  chargedToReseller: boolean;
  chargedAmount: number;
  costPrice: number | null;
  currentCost: number;
};

export type IndicatorInput = {
  movements: IndicatorMovement[];
  occurrences: IndicatorOccurrence[];
  /** Pagamentos de acertos recebidos no período. */
  received: number;
  /** Saldo a receber hoje (acertos pendentes + vendas sem acerto). */
  receivable: number;
  /** Mercadoria hoje nos expositores, a custo. */
  stockAtCost: number;
  /** Soma do custo dos expositores ativos. */
  displaysCost: number;
  /** Custo dos expositores cadastrados dentro do período. */
  displaysCostInPeriod: number;
  periodDays: number;
  /** Vendido no período por forma de pagamento, para estimar a taxa da maquininha. */
  salesByMethod?: { paymentMethod: string; total: number }[];
  rates?: MachineRates;
  /** Capital de cada expositor ativo (aparece no ranking mesmo sem venda). */
  displayCapital?: { displayId: string; code: string; resellerName: string | null; stockAtCost: number; displayCost: number }[];
};

type DisplayRow = {
  displayId: string;
  code: string;
  resellerName: string | null;
  units: number;
  revenue: number;
  transfer: number;
  cost: number;
  grossProfit: number;
  losses: number;
  stockAtCost: number;
  displayCost: number;
};

type ProductRow = { productId: string; name: string; units: number; revenue: number; grossProfit: number };

/** Repasse unitário de um movimento (antigo usa preço − comissão por unidade). */
export function movementTransfer(m: Pick<IndicatorMovement, "unitPrice" | "transferPrice" | "commissionAmount" | "quantity">) {
  if (m.transferPrice !== null) return m.transferPrice;
  if (m.commissionAmount !== null && m.quantity > 0) return m.unitPrice - m.commissionAmount / m.quantity;
  return m.unitPrice;
}

export function computeIndicators(input: IndicatorInput) {
  let revenue = 0;
  let transfer = 0;
  let cogs = 0;
  let units = 0;
  let estimatedUnits = 0;
  const byDisplay = new Map<string, DisplayRow>();
  for (const c of input.displayCapital ?? []) {
    byDisplay.set(c.displayId, {
      displayId: c.displayId,
      code: c.code,
      resellerName: c.resellerName,
      units: 0,
      revenue: 0,
      transfer: 0,
      cost: 0,
      grossProfit: 0,
      losses: 0,
      stockAtCost: c.stockAtCost,
      displayCost: c.displayCost,
    });
  }
  const byProduct = new Map<string, ProductRow>();

  for (const m of input.movements) {
    const sign = m.type === "SALE_CANCEL" ? -1 : 1;
    const qty = sign * m.quantity;
    // Custo zero na hora da venda = produto sem custo preenchido: usa o de hoje (estimado).
    const unitCost = m.costPrice || m.currentCost;
    const lineRevenue = qty * m.unitPrice;
    const lineTransfer = qty * movementTransfer(m);
    const lineCost = qty * unitCost;
    revenue += lineRevenue;
    transfer += lineTransfer;
    cogs += lineCost;
    units += qty;
    if (!m.costPrice) estimatedUnits += qty;

    const d = byDisplay.get(m.displayId) ?? {
      displayId: m.displayId,
      code: m.displayCode,
      resellerName: m.resellerName,
      units: 0,
      revenue: 0,
      transfer: 0,
      cost: 0,
      grossProfit: 0,
      losses: 0,
      stockAtCost: 0,
      displayCost: 0,
    };
    d.units += qty;
    d.revenue += lineRevenue;
    d.transfer += lineTransfer;
    d.cost += lineCost;
    byDisplay.set(m.displayId, d);

    const p = byProduct.get(m.productId) ?? { productId: m.productId, name: m.productName, units: 0, revenue: 0, grossProfit: 0 };
    p.units += qty;
    p.revenue += lineRevenue;
    p.grossProfit += lineTransfer - lineCost;
    byProduct.set(m.productId, p);
  }

  const lossesByType = new Map<OccurrenceType, { quantity: number; atPrice: number; charged: number; absorbedCost: number }>();
  let chargedRevenue = 0;
  let chargedCost = 0;
  let absorbedCost = 0;
  let unregisteredUnits = 0;
  let unregisteredValue = 0;
  for (const o of input.occurrences) {
    const unitCost = o.costPrice || o.currentCost;
    const row = lossesByType.get(o.type) ?? { quantity: 0, atPrice: 0, charged: 0, absorbedCost: 0 };
    row.quantity += o.quantity;
    row.atPrice += o.quantity * o.unitPrice;
    if (o.type === "UNREGISTERED_SALE") {
      // Já entra no faturamento pelo movimento SOLD do acerto; aqui é só divergência.
      unregisteredUnits += o.quantity;
      unregisteredValue += o.quantity * o.unitPrice;
    } else if (isLoss(o.type)) {
      if (o.chargedToReseller) {
        chargedRevenue += o.chargedAmount;
        chargedCost += o.quantity * unitCost;
        row.charged += o.chargedAmount;
      } else {
        absorbedCost += o.quantity * unitCost;
        row.absorbedCost += o.quantity * unitCost;
        const d = byDisplay.get(o.displayId);
        if (d) d.losses += o.quantity * unitCost;
      }
    }
    lossesByType.set(o.type, row);
  }

  const grossProfit = transfer - cogs;
  const fees = estimateMachineFee("DISPLAY", input.salesByMethod ?? [], input.rates ?? NO_RATES);
  const netProfit = grossProfit - fees.fee + (chargedRevenue - chargedCost) - absorbedCost - input.displaysCostInPeriod;
  const capital = input.stockAtCost + input.displaysCost;
  const monthlyNet = input.periodDays > 0 ? (netProfit / input.periodDays) * 30 : 0;

  const displays = [...byDisplay.values()]
    .map((d) => {
      const capital = d.stockAtCost + d.displayCost;
      // Retorno do ponto: margem menos perdas absorvidas, no ritmo do período.
      const monthly = input.periodDays > 0 ? ((d.transfer - d.cost - d.losses) / input.periodDays) * 30 : 0;
      return {
        ...d,
        revenue: round2(d.revenue),
        transfer: round2(d.transfer),
        cost: round2(d.cost),
        grossProfit: round2(d.transfer - d.cost),
        losses: round2(d.losses),
        stockAtCost: round2(d.stockAtCost),
        displayCost: round2(d.displayCost),
        capital: round2(capital),
        paybackMonths: monthly > 0 && capital > 0 ? round2(capital / monthly) : null,
      };
    })
    .sort((a, b) => b.grossProfit - a.grossProfit || b.revenue - a.revenue);
  const products = [...byProduct.values()]
    .filter((p) => p.units > 0)
    .map((p) => ({ ...p, revenue: round2(p.revenue), grossProfit: round2(p.grossProfit) }))
    .sort((a, b) => b.units - a.units || b.revenue - a.revenue);

  return {
    revenue: round2(revenue),
    transfer: round2(transfer),
    received: round2(input.received),
    receivable: round2(input.receivable),
    cogs: round2(cogs),
    grossProfit: round2(grossProfit),
    grossMargin: transfer > 0 ? round2((grossProfit / transfer) * 100) : null,
    chargedLosses: round2(chargedRevenue),
    chargedLossesCost: round2(chargedCost),
    absorbedLosses: round2(absorbedCost),
    displaysCostInPeriod: round2(input.displaysCostInPeriod),
    fees,
    netProfit: round2(netProfit),
    units,
    estimatedUnits,
    stockAtCost: round2(input.stockAtCost),
    displaysCost: round2(input.displaysCost),
    capital: round2(capital),
    /** Quantas vezes o estoque a custo "girou" no período (CMV ÷ estoque a custo). */
    turnover: input.stockAtCost > 0 ? round2(cogs / input.stockAtCost) : null,
    /** Meses para o resultado do ritmo atual pagar o capital investido. */
    paybackMonths: monthlyNet > 0 ? round2(capital / monthlyNet) : null,
    unregisteredUnits,
    unregisteredValue: round2(unregisteredValue),
    lossesByType: [...lossesByType.entries()].map(([type, row]) => ({
      type,
      quantity: row.quantity,
      atPrice: round2(row.atPrice),
      charged: round2(row.charged),
      absorbedCost: round2(row.absorbedCost),
    })),
    displays,
    products,
  };
}

export type DisplayIndicators = ReturnType<typeof computeIndicators>;
