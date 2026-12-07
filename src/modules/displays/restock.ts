/**
 * Sugestão de reposição de um expositor (só sugere — nada entra no pedido ou
 * na carga sem alguém confirmar):
 *   - giro: vendas dos últimos 30 dias (PDV + venda não registrada);
 *   - alvo: o maior entre o estoque mínimo e o giro previsto até a próxima
 *     visita (15 dias);
 *   - sugestão: alvo − saldo no expositor − o que já foi pedido e não chegou,
 *     limitada ao estoque central da loja.
 */
export const RESTOCK_WINDOW_DAYS = 30;
export const RESTOCK_HORIZON_DAYS = 15;

export type RestockInput = {
  productId: string;
  name: string;
  onDisplay: number;
  minQuantity: number;
  soldInWindow: number;
  centralStock: number;
  /** Já pedido (pedido aberto/parcial) e ainda não carregado. */
  pendingRequested?: number;
};

export type RestockSuggestion = RestockInput & {
  target: number;
  suggested: number;
  /** Faltou estoque na loja para sugerir tudo. */
  limitedByStock: boolean;
  reason: string;
};

export function suggestRestock(
  lines: RestockInput[],
  options: { windowDays?: number; horizonDays?: number } = {}
): RestockSuggestion[] {
  const windowDays = options.windowDays ?? RESTOCK_WINDOW_DAYS;
  const horizonDays = options.horizonDays ?? RESTOCK_HORIZON_DAYS;
  return lines
    .map((line) => {
      const forecast = Math.ceil((line.soldInWindow / windowDays) * horizonDays);
      const target = Math.max(line.minQuantity, forecast);
      const need = Math.max(0, target - line.onDisplay - (line.pendingRequested ?? 0));
      const suggested = Math.max(0, Math.min(need, line.centralStock));
      const reasons: string[] = [];
      if (line.minQuantity > 0 && line.onDisplay < line.minQuantity) reasons.push(`abaixo do mínimo (${line.minQuantity})`);
      if (forecast > 0) reasons.push(`vendeu ${line.soldInWindow} em ${windowDays} dias`);
      if (line.pendingRequested) reasons.push(`${line.pendingRequested} já pedido(s)`);
      if (need > suggested) reasons.push(`loja só tem ${line.centralStock}`);
      return {
        ...line,
        target,
        suggested,
        limitedByStock: need > suggested,
        reason: reasons.join(" · "),
      };
    })
    .filter((s) => s.suggested > 0 || s.limitedByStock)
    .sort((a, b) => b.suggested - a.suggested || a.name.localeCompare(b.name));
}

/** Situação do pedido conforme o que já foi carregado. */
export function restockStatusFor(items: { quantity: number; fulfilledQuantity: number }[]) {
  if (items.length > 0 && items.every((i) => i.fulfilledQuantity >= i.quantity)) return "DONE" as const;
  if (items.some((i) => i.fulfilledQuantity > 0)) return "PARTIAL" as const;
  return "OPEN" as const;
}
