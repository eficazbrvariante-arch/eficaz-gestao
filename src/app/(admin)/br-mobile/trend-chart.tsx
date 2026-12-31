import { formatBRL } from "@/lib/format";
import type { TrendDay } from "@/modules/br-mobile/mobile-sales-service";

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
/** "2026-12-31" → "qui 31/12", sem passar pelo fuso do servidor. */
function dayLabel(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return { week: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()], date: `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}` };
}

/** Vendas dos últimos dias em barras CSS. Quem não vê dinheiro vê a quantidade. O valor fica escrito em cima de cada barra. */
export function TrendChart({ days, showMoney }: { days: TrendDay[]; showMoney: boolean }) {
  const valueOf = (d: TrendDay) => (showMoney ? d.total : d.count);
  const max = Math.max(...days.map(valueOf));
  if (max <= 0) return <p className="text-sm text-text-secondary">Nenhuma venda nos últimos {days.length} dias.</p>;
  return (
    <ol className="space-y-2 text-sm">
      {days.map((d) => {
        const { week, date } = dayLabel(d.date);
        const text = showMoney ? formatBRL(d.total) : String(d.count);
        return (
          <li key={d.date} className="grid grid-cols-[5.5rem_1fr_6rem] items-center gap-2" title={`${date}: ${d.count} venda(s)`}>
            <span className="tabular-nums text-text-secondary">
              {week} {date}
            </span>
            <span aria-hidden="true" className="h-4 rounded bg-surface-elevated">
              <span className="block h-full rounded bg-gradient-to-r from-green-600 to-lime-400" style={{ width: `${(valueOf(d) / max) * 100}%` }} />
            </span>
            <span className="text-right font-semibold tabular-nums text-foreground">
              {text}
              {!showMoney && <span className="sr-only"> venda(s)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
