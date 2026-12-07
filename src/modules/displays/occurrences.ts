import { round2 } from "./transfer";

/**
 * Conferência do expositor: o que explica a falta de cada produto.
 * Regras de cobrança (decididas pela loja):
 *   - venda não registrada: cobrada pelo PREÇO DE VENDA (o representante
 *     perde o ganho daquela unidade);
 *   - extravio, furto, dano: a loja escolhe na hora — cobrar do
 *     representante pelo REPASSE ou a Eficaz BR absorver (pelo custo);
 *   - devolução: volta ao estoque da loja, sem cobrança.
 */
export const OCCURRENCE_TYPES = ["UNREGISTERED_SALE", "LOST", "THEFT", "DAMAGED", "RETURNED"] as const;
export type OccurrenceType = (typeof OCCURRENCE_TYPES)[number];

export const LOSS_TYPES: readonly OccurrenceType[] = ["LOST", "THEFT", "DAMAGED"];
export const isLoss = (type: OccurrenceType) => LOSS_TYPES.includes(type);

export const OCCURRENCE_LABELS: Record<OccurrenceType, string> = {
  UNREGISTERED_SALE: "Venda não registrada",
  LOST: "Extraviado",
  THEFT: "Furto",
  DAMAGED: "Danificado",
  RETURNED: "Devolução",
};

export type OccurrenceLine = {
  type: OccurrenceType;
  quantity: number;
  unitPrice: number;
  transferPrice: number;
  costPrice: number;
  chargeReseller?: boolean;
};

/** Quanto a ocorrência cobra do representante e quanto a Eficaz BR absorve. */
export function occurrenceCharge(line: OccurrenceLine) {
  const charged =
    line.type === "UNREGISTERED_SALE"
      ? round2(line.quantity * line.unitPrice)
      : isLoss(line.type) && line.chargeReseller
        ? round2(line.quantity * line.transferPrice)
        : 0;
  const absorbed = isLoss(line.type) && !line.chargeReseller ? round2(line.quantity * line.costPrice) : 0;
  return { charged, absorbed, chargedToReseller: charged > 0 };
}

/**
 * Reparte a falta de um produto entre as ocorrências informadas. O que não
 * for explicado vira "venda não registrada" (comportamento de sempre do
 * acerto). Explicar mais do que faltou é erro.
 */
export function allocateMissing<T extends { type: OccurrenceType; quantity: number }>(
  missing: number,
  informed: T[],
  fallback: (quantity: number) => T
): { ok: true; lines: T[] } | { ok: false; explained: number } {
  const valid = informed.filter((o) => o.quantity > 0);
  const explained = valid.reduce((acc, o) => acc + o.quantity, 0);
  if (explained > missing) return { ok: false, explained };
  const rest = missing - explained;
  return { ok: true, lines: rest > 0 ? [...valid, fallback(rest)] : valid };
}

/** Totais do acerto a partir das ocorrências (sem as vendas do PDV). */
export function summarizeOccurrences(lines: OccurrenceLine[]) {
  let unregisteredUnits = 0;
  let unregisteredAmount = 0;
  let lossesCharged = 0;
  let lossesAbsorbed = 0;
  let returnedUnits = 0;
  for (const line of lines) {
    const { charged, absorbed } = occurrenceCharge(line);
    if (line.type === "UNREGISTERED_SALE") {
      unregisteredUnits += line.quantity;
      unregisteredAmount += charged;
    } else if (line.type === "RETURNED") {
      returnedUnits += line.quantity;
    } else {
      lossesCharged += charged;
      lossesAbsorbed += absorbed;
    }
  }
  return {
    unregisteredUnits,
    unregisteredAmount: round2(unregisteredAmount),
    lossesCharged: round2(lossesCharged),
    lossesAbsorbed: round2(lossesAbsorbed),
    returnedUnits,
  };
}
