import { formatISODate, periodRange } from "@/lib/format";

/** Período escolhido por data (`?de=` e `?ate=`), inclusivo nas duas pontas. */
export type CustomPeriod = { from: string; to: string };

/** Máximo de linhas que uma lista mostra num período escolhido. */
export const PERIOD_LIST_LIMIT = 500;

function isRealDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Nulo se faltar data, se ela não existir ou se vier invertida: a tela segue sem período. */
export function parseCustomPeriod(from: unknown, to: unknown): CustomPeriod | null {
  return isRealDate(from) && isRealDate(to) && from <= to ? { from, to } : null;
}

/** Filtro de data do Prisma, ou `undefined` sem período. */
export function periodWhere(period: CustomPeriod | null) {
  if (!period) return undefined;
  const { start, end } = periodRange(period.from, period.to);
  return { gte: start, lt: end };
}

/** "01/12/2026" ou "01/12/2026 a 15/12/2026". */
export function periodLabel({ from, to }: CustomPeriod) {
  return from === to ? formatISODate(from) : `${formatISODate(from)} a ${formatISODate(to)}`;
}
