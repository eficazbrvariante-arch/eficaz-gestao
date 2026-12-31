/**
 * Cor de cada ponto no mapa da rede:
 *   - azul: possível ponto / em negociação;
 *   - vermelho: acerto vencido ou limite de crédito excedido;
 *   - amarelo: reposição sugerida ou visita atrasada (15+ dias sem acerto ou carga);
 *   - verde: regular.
 */
export const VISIT_OVERDUE_DAYS = 15;

export type PinColor = "blue" | "red" | "yellow" | "green";

export const PIN_COLORS: Record<PinColor, { hex: string; label: string }> = {
  blue: { hex: "#2563eb", label: "Possível ponto / em negociação" },
  red: { hex: "#dc2626", label: "Acerto vencido ou limite excedido" },
  yellow: { hex: "#eab308", label: "Reposição sugerida ou visita atrasada" },
  green: { hex: "#16a34a", label: "Regular" },
};

export function pinColor(input: {
  status: "PROSPECT" | "NEGOTIATING" | "ACTIVE" | "SUSPENDED" | "CLOSING" | "INACTIVE";
  overdue: boolean;
  overLimit: boolean;
  restockSuggested: boolean;
  hasDisplays: boolean;
  /** Dias desde a última visita (acerto ou carga); null = nunca visitado. */
  daysSinceVisit: number | null;
}): { color: PinColor; reasons: string[] } {
  if (input.status === "PROSPECT" || input.status === "NEGOTIATING") {
    return { color: "blue", reasons: [input.status === "PROSPECT" ? "Possível ponto" : "Em negociação"] };
  }
  const red: string[] = [];
  if (input.overdue) red.push("acerto vencido");
  if (input.overLimit) red.push("limite excedido");
  if (red.length > 0) return { color: "red", reasons: red };
  const yellow: string[] = [];
  if (input.restockSuggested) yellow.push("reposição sugerida");
  if (input.hasDisplays && (input.daysSinceVisit === null || input.daysSinceVisit >= VISIT_OVERDUE_DAYS)) {
    yellow.push(input.daysSinceVisit === null ? "sem visita registrada" : `${input.daysSinceVisit} dias sem visita`);
  }
  if (yellow.length > 0) return { color: "yellow", reasons: yellow };
  return { color: "green", reasons: ["regular"] };
}
