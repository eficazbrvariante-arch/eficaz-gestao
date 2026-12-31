import Link from "next/link";
import {
  Banknote,
  Boxes,
  Calculator,
  Clock,
  HandCoins,
  PiggyBank,
  ShoppingBag,
  Timer,
  TrendingUp,
  TriangleAlert,
  Trophy,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { formatBRL, periodRange } from "@/lib/format";
import { getDisplayIndicators } from "@/modules/displays/display-service";
import { OCCURRENCE_LABELS } from "@/modules/displays/occurrences";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { resolvePeriod } from "../../relatorios/period";
import { PeriodPicker } from "../../relatorios/report-nav";
import { RankBadge, SectionTitle, StatTile, type StatTone } from "../../dashboard/dashboard-ui";
import { getMachineRates } from "@/modules/finance/machine-rates";
import { MachineRatesButton } from "../rates-form";
import { BackLink } from "../section-ui";

const TOP = 15;

function Kpi({ hint, ...tile }: { label: string; value: string; hint?: string; tone: StatTone; icon: LucideIcon }) {
  return <StatTile {...tile}>{hint && <p className="mt-1 text-xs text-text-secondary">{hint}</p>}</StatTile>;
}

const money = (v: number) => formatBRL(v);
/** Prejuízo em vermelho; o sinal de menos no valor diz o mesmo sem depender da cor. */
const toneOf = (v: number): StatTone => (v < 0 ? "red" : "green");

/**
 * Indicadores gerenciais da rede de expositores. Só Admin: mostra custo e
 * resultado da Eficaz BR.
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
  const [r, rates] = await Promise.all([getDisplayIndicators(user.tenantId, start, end), getMachineRates(user.tenantId)]);
  const losses = r.lossesByType.filter((l) => l.type !== "UNREGISTERED_SALE");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Indicadores dos expositores"
        description="Resultado da rede no período: faturamento nos pontos, repasse, resultado e retorno do capital."
        actions={
          <>
            <MachineRatesButton rates={rates} />
            <BackLink />
          </>
        }
      />

      <PeriodPicker period={period} themed />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi tone="blue" icon={TrendingUp} label="Faturamento nos pontos" value={money(r.revenue)} hint={`${r.units} unidade(s) vendidas`} />
        <Kpi tone="teal" icon={HandCoins} label="Repasse gerado (receita Eficaz BR)" value={money(r.transfer)} />
        <Kpi tone="green" icon={Banknote} label="Repasse recebido no período" value={money(r.received)} />
        <Kpi tone="amber" icon={Clock} label="A receber hoje" value={money(r.receivable)} hint="acertos pendentes + vendas sem acerto, já sem o cartão" />
        <Kpi
          icon={Wallet}
          label="Margem antes das taxas"
          value={money(r.grossProfit)}
          tone={toneOf(r.grossProfit)}
          hint={r.grossMargin !== null ? `${r.grossMargin.toLocaleString("pt-BR")}% do repasse` : undefined}
        />
        <Kpi
          icon={PiggyBank}
          label="Resultado após custos conhecidos"
          value={money(r.netProfit)}
          tone={toneOf(r.netProfit)}
          hint={r.fees.missing.length > 0 ? `falta a taxa de ${r.fees.missing.join(" e ")}` : `taxa estimada: ${money(r.fees.fee)}`}
        />
        <Kpi
          tone="violet"
          icon={Boxes}
          label="Capital investido"
          value={money(r.capital)}
          hint={`${money(r.stockAtCost)} em mercadoria + ${money(r.displaysCost)} em expositores`}
        />
        <Kpi
          tone="blue"
          icon={Timer}
          label="Retorno estimado"
          value={r.paybackMonths !== null ? `${r.paybackMonths.toLocaleString("pt-BR")} meses` : "—"}
          hint={
            r.turnover !== null ? `giro do estoque: ${r.turnover.toLocaleString("pt-BR")}x no período` : "sem estoque nos pontos"
          }
        />
      </div>

      {r.estimatedUnits > 0 && (
        <p className="rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-warning">
          {r.estimatedUnits} unidade(s) foram vendidas antes de o custo estar preenchido: o resultado usa o custo de hoje do
          produto.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <SectionTitle icon={Trophy}>Ranking de expositores (por margem)</SectionTitle>
          {r.displays.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum expositor ativo.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-text-secondary">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Expositor</th>
                    <th className="py-2 pr-2 text-right font-medium">Un.</th>
                    <th className="py-2 pr-2 text-right font-medium">Faturamento</th>
                    <th className="py-2 pr-2 text-right font-medium">Repasse</th>
                    <th className="py-2 pr-2 text-right font-medium">Margem</th>
                    <th className="py-2 pr-2 text-right font-medium">Perdas</th>
                    <th className="py-2 pr-2 text-right font-medium">Capital</th>
                    <th className="py-2 text-right font-medium">Retorno</th>
                  </tr>
                </thead>
                <tbody>
                  {r.displays.map((d, index) => (
                    <tr key={d.displayId} className="border-b border-border last:border-0">
                      <td className="py-2 pr-2">
                        <span className="flex items-center gap-2">
                          <RankBadge position={index + 1} />
                          <span>
                            <Link href={`/expositores/${d.displayId}`} className="font-semibold text-foreground underline">
                              {d.code}
                            </Link>
                            {d.resellerName && (
                              <span className="block text-xs text-text-secondary">{d.resellerName}</span>
                            )}
                          </span>
                        </span>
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
          <SectionTitle icon={ShoppingBag}>Produtos mais vendidos</SectionTitle>
          {r.products.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda no período.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-text-secondary">
                <tr>
                  <th className="py-2 pr-2 font-medium">Produto</th>
                  <th className="py-2 pr-2 text-right font-medium">Un.</th>
                  <th className="py-2 pr-2 text-right font-medium">Faturamento</th>
                  <th className="py-2 text-right font-medium">Margem</th>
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
          <SectionTitle icon={TriangleAlert}>Perdas e divergências</SectionTitle>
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
              <li className="py-2 text-text-secondary">Nenhuma perda ou devolução no período.</li>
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
          <SectionTitle icon={Calculator}>Como cada número é calculado</SectionTitle>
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
              <dt className="font-medium text-foreground">Margem antes das taxas = repasse − custo da mercadoria vendida</dt>
              <dd>{money(r.transfer)} − {money(r.cogs)} = {money(r.grossProfit)}</dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Resultado após custos conhecidos</dt>
              <dd>
                Margem {money(r.grossProfit)} − taxa estimada da maquininha {money(r.fees.fee)} + perdas cobradas {money(r.chargedLosses)} − custo delas{" "}
                {money(r.chargedLossesCost)} − perdas absorvidas {money(r.absorbedLosses)} − expositores cadastrados no
                período {money(r.displaysCostInPeriod)} = {money(r.netProfit)}. Não é lucro líquido: aluguel, salários e
                impostos não entram.
              </dd>
            </div>
            <div>
              <dt className="font-medium text-foreground">Capital, giro e retorno</dt>
              <dd>
                Capital = mercadoria nos pontos a custo + custo dos expositores. Giro = custo vendido ÷ estoque a
                custo. Retorno = meses para esse resultado, no ritmo do período, pagar o capital. No ranking, o
                retorno de cada ponto usa a margem dele menos as perdas absorvidas.
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
