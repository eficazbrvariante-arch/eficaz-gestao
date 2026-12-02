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
