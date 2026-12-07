/**
 * Consignação por repasse — regra pura, sem banco, usada no servidor (venda
 * no PDV do portal, acerto) e nas prévias das telas.
 *
 * Cada produto no expositor tem dois valores:
 *   - preço de venda ao consumidor (`unitPrice`);
 *   - repasse à loja por unidade vendida (`transferPrice`).
 * O ganho do revendedor é a diferença. Exemplo: venda R$ 20,00, repasse
 * R$ 9,00 → ganho R$ 11,00 (55% da venda).
 *
 * Repasse que vale, nesta ordem: o gravado no próprio item do expositor →
 * o combinado com o revendedor → o padrão do produto → o preço inteiro (sem
 * repasse definido, o revendedor não ganha nada — nunca o contrário).
 */

export function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function resolveTransferPrice(options: {
  unitPrice: number;
  itemTransfer?: number | null;
  resellerTransfer?: number | null;
  defaultTransfer?: number | null;
}) {
  const raw = options.itemTransfer ?? options.resellerTransfer ?? options.defaultTransfer ?? options.unitPrice;
  return round2(Math.min(Math.max(raw, 0), options.unitPrice));
}

/** Ganho do revendedor por unidade. */
export function unitGain(unitPrice: number, transferPrice: number) {
  return round2(Math.max(0, unitPrice - transferPrice));
}

/** Margem do revendedor sobre a venda, em % (uma casa). */
export function gainMargin(unitPrice: number, transferPrice: number) {
  if (unitPrice <= 0) return 0;
  return Math.round((unitGain(unitPrice, transferPrice) / unitPrice) * 1000) / 10;
}

export type SaleLine = { quantity: number; unitPrice: number; transferPrice: number };

/** Total vendido, repasse e ganho de um conjunto de linhas. */
export function summarizeLines(lines: SaleLine[]) {
  const units = lines.reduce((acc, l) => acc + l.quantity, 0);
  const total = round2(lines.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0));
  const transfer = round2(lines.reduce((acc, l) => acc + l.quantity * l.transferPrice, 0));
  return { units, total, transfer, gain: round2(total - transfer) };
}

/** "12,50" / "12.50" / "1.234,56" → número com 2 casas, ou null. */
export function parseMoneyInput(raw: string) {
  const text = raw.trim();
  if (!text) return null;
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? round2(value) : null;
}

// ---------------------------------------------------------------- Descontos no PDV do portal

/** Desconto em reais (sobre o valor da linha / da venda) ou em porcentagem. */
export type DiscountInput = { type: "AMOUNT" | "PERCENT"; value: number };

export type DiscountLineInput = {
  productId: string;
  quantity: number;
  /** Preço de tabela no expositor (vem do servidor). */
  listPrice: number;
  /** Repasse por unidade — nunca muda com desconto. */
  transferPrice: number;
  discount?: DiscountInput | null;
};

export type DiscountedLine = DiscountLineInput & {
  /** Preço efetivo por unidade, em centavos exatos (quantidade × preço = total da linha). */
  unitPrice: number;
  /** Desconto da linha em R$ (preço de tabela × qtd − total). */
  discountAmount: number;
  total: number;
  transfer: number;
  /** Ganho do representante na linha — pode ser negativo (venda abaixo do repasse). */
  gain: number;
};

function discountValue(base: number, discount: DiscountInput | null | undefined) {
  if (!discount || !Number.isFinite(discount.value) || discount.value <= 0) return 0;
  const raw = discount.type === "PERCENT" ? (base * Math.min(discount.value, 100)) / 100 : discount.value;
  return Math.min(round2(raw), base);
}

/**
 * Aplica desconto por produto e/ou no total da venda. O desconto no total é
 * rateado entre as linhas na proporção do valor de cada uma. O preço efetivo
 * de cada unidade é arredondado ao centavo, então o desconto final pode
 * diferir do pedido em poucos centavos — o servidor e a tela usam esta mesma
 * função, então o que aparece na tela é o que é gravado.
 *
 * O repasse de cada linha nunca muda: o desconto sai do ganho do
 * representante, que pode ficar negativo.
 */
export function applyDiscounts(lines: DiscountLineInput[], saleDiscount?: DiscountInput | null) {
  // 1) desconto por linha
  const afterLine = lines.map((l) => {
    const gross = round2(l.quantity * l.listPrice);
    return { line: l, gross, net: round2(gross - discountValue(gross, l.discount)) };
  });
  // 2) desconto no total, rateado
  const base = round2(afterLine.reduce((acc, l) => acc + l.net, 0));
  const totalCut = discountValue(base, saleDiscount);
  let remaining = totalCut;
  const withSale = afterLine.map((l, index) => {
    const isLast = index === afterLine.length - 1;
    const share = isLast ? remaining : base > 0 ? round2((totalCut * l.net) / base) : 0;
    const cut = Math.min(share, l.net);
    remaining = round2(remaining - cut);
    return { ...l, net: round2(l.net - cut) };
  });
  // 3) preço unitário em centavos exatos
  const result: DiscountedLine[] = withSale.map(({ line, net }) => {
    const unitPrice = line.quantity > 0 ? Math.max(0, round2(net / line.quantity)) : 0;
    const total = round2(unitPrice * line.quantity);
    const transfer = round2(line.transferPrice * line.quantity);
    return {
      ...line,
      unitPrice,
      discountAmount: round2(Math.max(0, line.quantity * line.listPrice - total)),
      total,
      transfer,
      gain: round2(total - transfer),
    };
  });
  const subtotal = round2(lines.reduce((acc, l) => acc + l.quantity * l.listPrice, 0));
  const total = round2(result.reduce((acc, l) => acc + l.total, 0));
  const transfer = round2(result.reduce((acc, l) => acc + l.transfer, 0));
  const belowTransfer = result.filter((l) => l.unitPrice < l.transferPrice);
  return {
    lines: result,
    subtotal,
    discountTotal: round2(subtotal - total),
    total,
    transfer,
    gain: round2(total - transfer),
    /** Prejuízo assumido pelo representante nas linhas abaixo do repasse (positivo). */
    loss: round2(belowTransfer.reduce((acc, l) => acc + (l.transfer - l.total), 0)),
    belowTransfer: belowTransfer.length > 0,
  };
}
