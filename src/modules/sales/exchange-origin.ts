import { addDaysISO, todayISO } from "@/lib/format";

/**
 * Garantia na troca por defeito.
 *
 * A troca gera crédito de loja e o produto novo sai em outra venda. A garantia,
 * porém, conta sempre da PRIMEIRA compra: trocar (uma ou dez vezes) não renova
 * o prazo. Aqui descobrimos de qual compra veio cada item trocado, para a nota
 * nova sair com a data certa. Nada é gravado: é tudo deduzido das trocas e das
 * vendas que já existem.
 */
export const WARRANTY_MONTHS = 3;

/**
 * Prazo para o crédito da troca virar o mesmo produto de novo. Depois disso a
 * venda é tratada como compra nova, com garantia própria.
 */
export const EXCHANGE_MATCH_DAYS = 30;

export type OriginSale = { id: string; number: number; createdAt: Date };

/** Unidades trocadas por defeito, com a venda em que foram trocadas. */
export type ExchangeRecord = {
  saleItemId: string;
  productId: string;
  quantity: number;
  reportedAt: Date;
  sale: OriginSale;
};

/** Item de venda (não cancelada) paga, ao menos em parte, com crédito de loja. */
export type CreditSaleItem = { saleItemId: string; productId: string; quantity: number; createdAt: Date };

export type ItemOrigin = { sale: OriginSale; quantity: number; exchangedAt: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Para cada item que repôs um produto trocado, a primeira compra dele. Recebe
 * as trocas e as vendas com crédito de UM cliente. As trocas são seguidas em
 * ordem, então a troca de um item que já era reposição aponta para a compra
 * original, e não para a troca anterior.
 */
export function resolveExchangeOrigins(exchanges: ExchangeRecord[], creditItems: CreditSaleItem[]) {
  const origins = new Map<string, ItemOrigin[]>();
  const items = [...creditItems].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const free = new Map(items.map((i) => [i.saleItemId, i.quantity]));

  for (const exchange of [...exchanges].sort((a, b) => a.reportedAt.getTime() - b.reportedAt.getTime())) {
    const first = origins.get(exchange.saleItemId)?.[0]?.sale ?? exchange.sale;
    const deadline = exchange.reportedAt.getTime() + EXCHANGE_MATCH_DAYS * DAY_MS;
    let pending = exchange.quantity;

    for (const item of items) {
      if (pending === 0) break;
      const available = free.get(item.saleItemId) ?? 0;
      const time = item.createdAt.getTime();
      if (item.productId !== exchange.productId || available === 0) continue;
      if (time < exchange.reportedAt.getTime() || time > deadline) continue;

      const quantity = Math.min(available, pending);
      free.set(item.saleItemId, available - quantity);
      pending -= quantity;
      origins.set(item.saleItemId, [
        ...(origins.get(item.saleItemId) ?? []),
        { sale: first, quantity, exchangedAt: exchange.reportedAt },
      ]);
    }
  }
  return origins;
}

/** Último dia da garantia (`YYYY-MM-DD`): mesmo dia, 3 meses depois da compra. */
export function warrantyEndISO(purchasedAt: Date) {
  const [year, month, day] = todayISO(purchasedAt).split("-").map(Number);
  const target = month - 1 + WARRANTY_MONTHS;
  const y = year + Math.floor(target / 12);
  const m = (target % 12) + 1;
  // Mês mais curto (30/11 → fevereiro): vale o último dia do mês.
  const nextMonth = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const lastDay = Number(addDaysISO(nextMonth, -1).slice(8));
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}
