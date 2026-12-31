import { periodLabel, type CustomPeriod } from "@/lib/custom-period";
import { addDaysISO, periodRange, todayISO } from "@/lib/format";

/** Períodos do Dashboard, em dias (contando hoje). */
export const DASHBOARD_PERIODS = [
  { days: 1, param: "hoje", label: "Hoje" },
  { days: 7, param: "7", label: "7 dias" },
  { days: 30, param: "30", label: "30 dias" },
] as const;

export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];

/** Lê `?periodo=` da URL; qualquer valor desconhecido cai em "Hoje". */
export function resolveDashboardPeriod(param: string | string[] | undefined): DashboardPeriod {
  return DASHBOARD_PERIODS.find((p) => p.param === param) ?? DASHBOARD_PERIODS[0];
}

/**
 * Janela do período e a janela anterior usada na comparação. A anterior
 * termina no MESMO HORÁRIO de agora: comparar a manhã de hoje com ontem
 * inteiro mostraria queda todo dia até o fechamento. Período escolhido por data
 * que já terminou compara com o mesmo tanto de dias antes, inteiro.
 */
export function dashboardWindows(period: number | CustomPeriod, now = new Date()) {
  const today = todayISO(now);
  const range = typeof period === "number" ? { from: addDaysISO(today, -(period - 1)), to: today } : period;
  const { start, end } = periodRange(range.from, range.to);
  const shift = end.getTime() - start.getTime();
  return {
    current: { start, end },
    previous: {
      start: new Date(start.getTime() - shift),
      end: new Date(Math.min(now.getTime(), end.getTime()) - shift),
    },
    days: Math.round(shift / (24 * 60 * 60 * 1000)),
    label: periodLabel(range),
  };
}

/** Variação percentual inteira; `null` quando não há base para comparar. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export type HourBucket = { hour: number; total: number; count: number };

/** Hora (0–23) no fuso da loja — deslocamento fixo -03:00, como `periodRange`. */
function storeHour(date: Date) {
  return (date.getUTCHours() + 21) % 24;
}

/**
 * Soma as vendas por hora do dia. Mostra sempre 8h–18h e só estica o eixo
 * quando há venda fora disso, para o gráfico não mudar de forma a cada venda.
 */
export function bucketSalesByHour(sales: { createdAt: Date; total: number }[]): HourBucket[] {
  let first = 8;
  let last = 18;
  const byHour = new Map<number, { cents: number; count: number }>();
  for (const sale of sales) {
    const hour = storeHour(sale.createdAt);
    first = Math.min(first, hour);
    last = Math.max(last, hour);
    const bucket = byHour.get(hour) ?? { cents: 0, count: 0 };
    byHour.set(hour, {
      cents: bucket.cents + Math.round(sale.total * 100),
      count: bucket.count + 1,
    });
  }
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const bucket = byHour.get(first + i);
    return { hour: first + i, total: (bucket?.cents ?? 0) / 100, count: bucket?.count ?? 0 };
  });
}
