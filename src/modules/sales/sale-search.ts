/** Interpreta o que foi digitado na busca de Vendas. Sem banco aqui: a consulta fica em `sale-search-service.ts`. */

export type SaleSearchTerm =
  /** Número da venda ou da OS; "OS 189" procura só OS. */
  | { kind: "number"; number: number; onlyOs: boolean }
  /** Valor total, ex.: "50,00" ou "R$ 50". */
  | { kind: "amount"; amount: string }
  /** Telefone, CPF/CNPJ ou código de barras, só os dígitos. */
  | { kind: "digits"; digits: string }
  /** Palavras sem acento e em minúsculas: todas precisam aparecer. */
  | { kind: "words"; words: string[] };

export const MAX_SEARCH_LENGTH = 80;
const MAX_WORDS = 6;

/** Letras com acento e a versão sem acento, na mesma ordem (usadas também no `translate` do banco). */
export const ACCENTED = "áàâãäéèêëíìîïóòôõöúùûüç";
export const PLAIN = "aaaaaeeeeiiiiooooouuuuc";

export function normalizeText(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function parseSaleSearch(raw: string | undefined): SaleSearchTerm | null {
  const text = (raw ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
  if (!text) return null;

  const number = /^(os)?\s*(?:#|n[ºo°]?)?\s*(\d{1,7})$/i.exec(text);
  if (number) return { kind: "number", number: Number(number[2]), onlyOs: Boolean(number[1]) };

  const amount = /^(r\$)?\s*(\d{1,3}(?:\.\d{3})+|\d{1,7})(?:,(\d{1,2}))?$/i.exec(text);
  if (amount && (amount[1] || amount[3])) {
    return { kind: "amount", amount: `${amount[2].replaceAll(".", "")}.${(amount[3] ?? "").padEnd(2, "0")}` };
  }

  if (/^[\d\s().+/-]+$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    // Número colado do WhatsApp vem com o 55 do Brasil; no cadastro ele costuma faltar.
    if (digits.length >= 8) {
      return { kind: "digits", digits: /^\+?55\d{10,11}$/.test(text.replace(/[\s()./-]/g, "")) ? digits.slice(2) : digits };
    }
  }

  return { kind: "words", words: normalizeText(text).split(/\s+/).slice(0, MAX_WORDS) };
}
