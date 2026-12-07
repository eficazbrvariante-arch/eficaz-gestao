import Link from "next/link";
import { requireUser } from "@/lib/session";
import { formatBRL, periodRange } from "@/lib/format";
import { getDisplayIndicators } from "@/modules/displays/display-service";
import { OCCURRENCE_LABELS } from "@/modules/displays/occurrences";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { resolvePeriod } from "../../relatorios/period";
import { PeriodPicker } from "../../relatorios/report-nav";

const TOP = 15;

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "success" | "danger" }) {
  return (
    <div className="rounded-md border border-border bg-surface p-3">
      <p className="text-xs text-text-muted">{label}</p>
      <p
        className={
          tone === "success"
            ? "text-lg font-semibold text-success"
            : tone === "danger"
              ? "text-lg font-semibold text-danger"
              : "text-lg font-semibold text-foreground"
        }
      >
        {value}
      </p>
      {hint && <p className="text-xs text-text-muted">{hint}</p>}
    </div>
  );
}

const money = (v: number) => formatBRL(v);
const toneOf = (v: number): "success" | "danger" => (v < 0 ? "danger" : "success");

/**
 * Indicadores gerenciais da rede de expositores. Só Admin: mostra custo e
 * lucro da Eficaz BR.
 */
export default async function IndicadoresExpositoresPage({
  searchParams,
}: {
  searchParams: Promise<{ de?: string; ate?: string }>;
}) {
  const user = await requireUser();
  if (user.role !== "ADMIN") {
    return (
      <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary shadow-sm">
        Só o administrador vê os indicadores dos expositores (eles usam o custo dos produtos).
      </div>
    );
  }

  const period = resolvePeriod(await searchParams);
  const { start, end } = periodRange(period.from, period.to);
  const r = await getDisplayIndicators(user.tenantId, start, end);
  const losses = r.lossesByType.filter((l) => l.type !== "UNREGISTERED_SALE");

  return (
    <div>
      <PageHeader
        title="Indicadores dos expositores"
        description="Resultado da rede no período: faturamento nos pontos, repasse, lucro e retorno do capital."
        actions={
          <Link
            href="/expositores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />

      <PeriodPicker period={period} />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Faturamento nos pontos" value={money(r.revenue)} hint={`${r.units} unidade(s) vendidas`} />
        <Kpi label="Repasse gerado (receita Eficaz BR)" value={money(r.transfer)} />
        <Kpi label="Repasse recebido no período" value={money(r.received)} />
        <Kpi label="A receber hoje" value={money(r.receivable)} hint="acertos pendentes + vendas sem acerto" />
        <Kpi
          label="Lucro bruto"
          value={money(r.grossProfit)}
          tone={toneOf(r.grossProfit)}
          hint={r.grossMargin !== null ? `${r.grossMargin.toLocaleString("pt-BR")}% do repasse` : undefined}
        />
        <Kpi label="Lucro líquido" value={money(r.netProfit)} tone={toneOf(r.netProfit)} />
        <Kpi
          label="Capital investido"
          value={money(r.capital)}
          hint={`${money(r.stockAtCost)} em mercadoria + ${money(r.displaysCost)} em expositores`}
        />
        <Kpi
          label="Retorno estimado"
          value={r.paybackMonths !== null ? `${r.paybackMonths.toLocaleString("pt-BR")} meses` : "—"}
          hint={
            r.turnover !== null ? `giro do estoque: ${r.turnover.toLocaleString("pt-BR")}x no período` : "sem estoque nos pontos"
          }
        />
      </div>

      {r.estimatedUnits > 0 && (
        <p className="mb-4 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
          {r.estimatedUnits} unidade(s) são de vendas antigas sem custo gravado: o lucro usa o custo atual do produto
          (estimado).
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle>Ranking de expositores</CardTitle>
          {r.displays.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhum expositor ativo.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-text-muted">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Expositor</th>
                    <th className="py-2 pr-2 text-right font-medium">Un.</th>
                    <th className="py-2 pr-2 text-right font-medium">Faturamento</th>
                    <th className="py-2 pr-2 text-right font-medium">Repasse</th>
                    <th className="py-2 pr-2 text-right font-medium">Lucro bruto</th>
                    <th className="py-2 pr-2 text-right font-medium">Perdas</th>
                    <th className="py-2 pr-2 text-right font-medium">Capital</th>
                    <th className="py-2 text-right font-medium">Retorno</th>
                  </tr>
                </thead>
                <tbody>
                  {r.displays.map((d) => (
                    <tr key={d.displayId} className="border-b border-border last:border-0">
                      <td className="py-2 pr-2">
                        <Link href={`/expositores/${d.displayId}`} className="font-medium text-brand hover:underline">
                          {d.code}
                        </Link>
                        {d.resellerName && <span className="block text-xs text-text-muted">{d.resellerName}</span>}
                      </td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{d.units}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{money(d.revenue)}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{money(d.transfer)}</td>
                      <td className={d.grossProfit < 0 ? "py-2 pr-2 text-right text-danger" : "py-2 pr-2 text-right text-success"}>
                        {money(d.grossProfit)}
                      </td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{d.losses > 0 ? money(d.losses) : "—"}</td>
                      <td
                        className="py-2 pr-2 text-right text-text-secondary"
                        title={`${money(d.stockAtCost)} em mercadoria + ${money(d.displayCost)} do expositor`}
                      >
                        {money(d.capital)}
                      </td>
                      <td className="py-2 text-right text-text-secondary">
                        {d.paybackMonths !== null ? `${d.paybackMonths.toLocaleString("pt-BR")} m` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <CardTitle>Produtos mais vendidos</CardTitle>
          {r.products.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhuma venda no período.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-text-muted">
                <tr>
                  <th className="py-2 pr-2 font-medium">Produto</th>
                  <th className="py-2 pr-2 text-right font-medium">Un.</th>
                  <th className="py-2 pr-2 text-right font-medium">Faturamento</th>
                  <th className="py-2 text-right font-medium">Lucro bruto</th>
                </tr>
              </thead>
              <tbody>
                {r.products.slice(0, TOP).map((p) => (
                  <tr key={p.productId} className="border-b border-border last:border-0">
                    <td className="py-2 pr-2 text-foreground">{p.name}</td>
                    <td className="py-2 pr-2 text-right text-text-secondary">{p.units}</td>
                    <td className="py-2 pr-2 text-right text-text-secondary">{money(p.revenue)}</td>
                    <td className={p.grossProfit < 0 ? "py-2 text-right text-danger" : "py-2 text-right text-success"}>
                      {money(p.grossProfit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <CardTitle>Perdas e divergências</CardTitle>
          <ul className="mb-3 divide-y divide-border text-sm">
            <li className="flex justify-between gap-2 py-2">
              <span className="text-text-secondary">
                Vendas não registradas (cobradas pelo preço de venda, já no faturamento)
              </span>
              <span className="whitespace-nowrap text-foreground">
                {r.unregisteredUnits} un. · {money(r.unregisteredValue)}
              </span>
            </li>
            {losses.length === 0 ? (
              <li className="py-2 text-text-muted">Nenhuma perda ou devolução no período.</li>
            ) : (
              losses.map((l) => (
                <li key={l.type} className="flex justify-between gap-2 py-2">
                  <span className="text-text-secondary">{OCCURRENCE_LABELS[l.type]}</span>
                  <span className="whitespace-nowrap text-right text-foreground">
                    {l.quantity} un.
                    {l.charged > 0 && <> · cobrado {money(l.charged)}</>}
                    {l.absorbedCost > 0 && <span className="text-danger"> · absorvido {money(l.absorbedCost)}</span>}
                  </span>
                </li>
              ))
            )}
          </ul>
        </Card>

        <Card>
          <CardTitle>Como cada número é calculado</CardTitle>
          <dl className="space-y-2 text-sm text-text-secondary">
            <div>
              <dt className="font-medium text-foreground">Faturamento</dt>
              <dd>Vendido ao consumidor nos pontos (PDV + vendas não registradas), menos cancelamentos.</dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Repasse</dt>
              <dd>O que os pontos devem à Eficaz BR por essas vendas. Recebido = pagamentos de acertos no período.</dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Lucro bruto = repasse − custo da mercadoria vendida</dt>
              <dd>{money(r.transfer)} − {money(r.cogs)} = {money(r.grossProfit)}</dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Lucro líquido</dt>
              <dd>
                Lucro bruto {money(r.grossProfit)} + perdas cobradas {money(r.chargedLosses)} − custo delas{" "}
                {money(r.chargedLossesCost)} − perdas absorvidas {money(r.absorbedLosses)} − expositores cadastrados no
                período {money(r.displaysCostInPeriod)} = {money(r.netProfit)}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Capital, giro e retorno</dt>
              <dd>
                Capital = mercadoria nos pontos a custo + custo dos expositores. Giro = custo vendido ÷ estoque a
                custo. Retorno = meses para o lucro líquido, no ritmo do período, pagar o capital. No ranking, o
                retorno de cada ponto usa o lucro bruto dele menos as perdas absorvidas.
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
