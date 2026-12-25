import { formatBRL } from "@/lib/format";
import type { HourBucket } from "@/modules/dashboard/dashboard-metrics";

/**
 * Vendas por hora em barras CSS (sem lib de gráfico, ver Design System).
 * `showMoney` falso mostra quantidade de vendas — quem não vê Relatórios não
 * vê faturamento. O valor aparece ao passar o mouse; leitor de tela recebe a
 * tabela equivalente.
 */
export function HourlySalesChart({ buckets, showMoney }: { buckets: HourBucket[]; showMoney: boolean }) {
  const valueOf = (b: HourBucket) => (showMoney ? b.total : b.count);
  const countText = (n: number) => `${n} ${n === 1 ? "venda" : "vendas"}`;
  const max = Math.max(...buckets.map(valueOf));
  // No máximo ~7 horas escritas no eixo, para não embolar em card estreito.
  const labelStep = Math.ceil(buckets.length / 7);
  const peak = buckets.find((b) => valueOf(b) === max);

  if (max <= 0) {
    return <p className="text-sm text-text-secondary">Nenhuma venda neste período ainda.</p>;
  }

  return (
    <div>
      {peak && (
        <p className="mb-4 text-sm text-text-secondary">
          Melhor horário: <span className="font-semibold text-foreground">{peak.hour}h</span> ·{" "}
          {showMoney ? formatBRL(peak.total) : countText(peak.count)}
        </p>
      )}
      <div aria-hidden="true" className="flex h-40 items-stretch gap-0.5 border-b border-border">
        {buckets.map((bucket, index) => {
          const value = valueOf(bucket);
          return (
            <div
              key={bucket.hour}
              className="group relative flex min-w-0 flex-1 items-end justify-center rounded-t hover:bg-surface-hover"
            >
              {value > 0 && (
                <div
                  className="w-full max-w-6 rounded-t bg-gradient-to-t from-green-600 to-lime-400 group-hover:from-green-500 group-hover:to-lime-300"
                  style={{ height: `${Math.max(2, (value / max) * 100)}%` }}
                />
              )}
              <div
                className={`pointer-events-none absolute top-0 z-10 hidden whitespace-nowrap rounded-md border border-border bg-surface-elevated px-2 py-1 text-xs text-foreground group-hover:block ${
                  index < buckets.length / 2 ? "left-0" : "right-0"
                }`}
              >
                {bucket.hour}h · {showMoney && `${formatBRL(bucket.total)} · `}
                {countText(bucket.count)}
              </div>
            </div>
          );
        })}
      </div>
      <div aria-hidden="true" className="mt-1 flex gap-0.5 text-xs text-text-secondary">
        {buckets.map((bucket, index) => (
          <span key={bucket.hour} className="min-w-0 flex-1 text-center">
            {index % labelStep === 0 && `${bucket.hour}h`}
          </span>
        ))}
      </div>
      {/* `sr-only` no wrapper: aplicado direto na <table>, a altura não encolhe. */}
      <div className="relative">
        <div className="sr-only">
      <table>
        <caption>Vendas por hora</caption>
        <thead>
          <tr>
            <th scope="col">Hora</th>
            <th scope="col">Vendas</th>
            {showMoney && <th scope="col">Valor</th>}
          </tr>
        </thead>
        <tbody>
          {buckets.map((bucket) => (
            <tr key={bucket.hour}>
              <th scope="row">{bucket.hour}h</th>
              <td>{bucket.count}</td>
              {showMoney && <td>{formatBRL(bucket.total)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      </div>
    </div>
  );
}
