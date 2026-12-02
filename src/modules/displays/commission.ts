/**
 * Comissão do revendedor nos expositores — regra pura, sem banco, usada
 * tanto no acerto (servidor) quanto na prévia da tela de visita (cliente).
 *
 * Cada produto vendido usa a primeira regra que existir, nesta ordem:
 *   1. comissão combinada com o revendedor para aquele produto;
 *   2. comissão padrão do produto (vale para todos os revendedores);
 *   3. comissão geral do revendedor (do cadastro dele).
 *
 * PERCENT: % do valor vendido da linha. FIXED: R$ por unidade vendida —
 * nunca passa do valor vendido da linha (a loja não fica devendo ao
 * revendedor por um item).
 */

export type CommissionKind = "PERCENT" | "FIXED";
export type CommissionRule = { type: CommissionKind; value: number };
export type CommissionSource = "RESELLER_PRODUCT" | "DEFAULT_PRODUCT" | "RESELLER";

export const COMMISSION_KIND_LABELS: Record<CommissionKind, string> = {
  PERCENT: "%",
  FIXED: "R$ por unidade",
};

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

/** Regra geral do cadastro do revendedor (`commissionType` + campo do tipo). */
export function resellerGeneralRule(reseller: {
  commissionType: CommissionKind;
  commissionPercent: number | { toString(): string };
  commissionFixed: number | { toString(): string };
} | null): CommissionRule {
  if (!reseller) return { type: "PERCENT", value: 0 };
  return reseller.commissionType === "FIXED"
    ? { type: "FIXED", value: Number(reseller.commissionFixed) }
    : { type: "PERCENT", value: Number(reseller.commissionPercent) };
}

export function resolveCommissionRule(options: {
  resellerProduct: CommissionRule | null;
  defaultProduct: CommissionRule | null;
  reseller: CommissionRule;
}): { rule: CommissionRule; source: CommissionSource } {
  if (options.resellerProduct) return { rule: options.resellerProduct, source: "RESELLER_PRODUCT" };
  if (options.defaultProduct) return { rule: options.defaultProduct, source: "DEFAULT_PRODUCT" };
  return { rule: options.reseller, source: "RESELLER" };
}

/** Comissão de uma linha vendida (quantidade × preço unitário). */
export function lineCommission(rule: CommissionRule, unitPrice: number, quantity: number) {
  const gross = round2(unitPrice * quantity);
  if (quantity <= 0 || gross <= 0 || rule.value <= 0) return 0;
  const amount = rule.type === "FIXED" ? rule.value * quantity : (gross * rule.value) / 100;
  return round2(Math.min(amount, gross));
}

/** "20%" ou "R$ 5,00/un." */
export function formatCommissionRule(rule: CommissionRule) {
  if (rule.type === "FIXED") {
    return `${rule.value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}/un.`;
  }
  return `${rule.value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
}
