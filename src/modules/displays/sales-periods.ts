import { addDaysISO, periodRange, todayISO } from "@/lib/format";

/**
 * Vendas do PDV do portal resumidas por período, para a loja acompanhar cada
 * expositor. Os dias são de calendário (fuso da loja) e sempre incluem hoje:
 * "3 dias" = hoje e os 2 dias anteriores.
 */
export const SALES_PERIODS = [
  { days: 1, label: "Hoje" },
  { days: 3, label: "3 dias" },
  { days: 7, label: "7 dias" },
] as const;

/** Formas de pagamento que o PDV do portal aceita, na ordem em que aparecem. */
export const PORTAL_PAYMENT_METHODS = ["CASH", "PIX", "DEBIT", "CREDIT"] as const;

export type SaleForPeriods = { createdAt: Date; total: number; itemsCount: number; paymentMethod: string };

export type PaymentSummary = { method: string; total: number; sales: number };

export type PeriodSales = {
  days: number;
  label: string;
  /** Datas `YYYY-MM-DD`, inclusivas. */
  from: string;
  to: string;
  total: number;
  sales: number;
  items: number;
  payments: PaymentSummary[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Início do período mais longo — o que precisa ser buscado no banco. */
export function salesPeriodsStart(now = new Date()) {
  const today = todayISO(now);
  const longest = Math.max(...SALES_PERIODS.map((p) => p.days));
  return periodRange(addDaysISO(today, 1 - longest), today).start;
}

export function summarizeSalesPeriods(sales: SaleForPeriods[], now = new Date()): PeriodSales[] {
  const to = todayISO(now);
  return SALES_PERIODS.map(({ days, label }) => summarizeSales(sales, { days, label, from: addDaysISO(to, 1 - days), to }));
}

/** Resumo de um período qualquer; `from` e `to` são inclusivos. */
export function summarizeSales(
  sales: SaleForPeriods[],
  { days, label, from, to }: Pick<PeriodSales, "days" | "label" | "from" | "to">
): PeriodSales {
  const { start, end } = periodRange(from, to);
  const inPeriod = sales.filter((s) => s.createdAt >= start && s.createdAt < end);
  // As quatro formas aparecem sempre, mesmo zeradas; outra qualquer entra no
  // fim, para a soma das formas nunca ficar diferente do total.
  const methods = new Set<string>([...PORTAL_PAYMENT_METHODS, ...inPeriod.map((s) => s.paymentMethod)]);
  return {
    days,
    label,
    from,
    to,
    total: round2(inPeriod.reduce((acc, s) => acc + s.total, 0)),
    sales: inPeriod.length,
    items: inPeriod.reduce((acc, s) => acc + s.itemsCount, 0),
    payments: [...methods].map((method) => {
      const paid = inPeriod.filter((s) => s.paymentMethod === method);
      return { method, total: round2(paid.reduce((acc, s) => acc + s.total, 0)), sales: paid.length };
    }),
  };
}
