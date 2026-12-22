/**
 * Nome do expositor que o REPRESENTANTE vê (portal e comprovante). O código
 * interno (`EXP-001`) é só controle da loja: ele deixaria qualquer um deduzir
 * quantos expositores existem na rede. Com um expositor só: "Meu expositor";
 * com mais de um, numeração só entre os dele ("Expositor 1", "Expositor 2").
 */
export function portalDisplayLabel(index: number, total: number) {
  return total > 1 ? `Expositor ${index + 1}` : "Meu expositor";
}
