import Link from "next/link";
import { Banknote, Calculator, CreditCard, HandCoins, Layers, Package, Receipt, ShoppingBag, TriangleAlert, Trophy, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL, periodRange } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { getMobileFilterOptions, getMobileResults } from "@/modules/br-mobile/results-service";
import { getDisplayIndicators } from "@/modules/displays/display-service";
import { RankBadge, SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { BackLink } from "../../expositores/section-ui";
import { resolvePeriod } from "../../relatorios/period";
import { PeriodPicker } from "../../relatorios/report-nav";
import { getMachineRates } from "@/modules/finance/machine-rates";
import { MachineRatesButton } from "../../expositores/rates-form";
import { NoBrMobilePermission, PersonPhoto } from "../ui";

type Params = { de?: string; ate?: string; motoboy?: string; cidade?: string; produto?: string };

export default async function MobileResultsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return <NoBrMobilePermission />;
  const params = await searchParams;
  const period = resolvePeriod(params);
  const range = periodRange(period.from, period.to);
  const options = await getMobileFilterOptions(user.tenantId);
  // Só aceita da URL o que existe nas opções desta loja.
  const resellerId = options.people.find((p) => p.id === params.motoboy)?.id;
  const city = options.cities.find((c) => c === params.cidade);
  const productId = options.products.find((p) => p.id === params.produto)?.id;
  const filtered = !!(resellerId || city || productId);
  const [rates, r, displays] = await Promise.all([
    getMachineRates(user.tenantId),
    getMobileResults(user.tenantId, range, { resellerId, city, productId }),
    filtered ? null : getDisplayIndicators(user.tenantId, range.start, range.end),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader title="Resultados dos motoboys" description="Vendas, ganhos, custo e resultado no período." actions={<><MachineRatesButton rates={rates} /><BackLink href="/br-mobile" /></>} />
      <PeriodPicker period={period} themed extraParams={{ motoboy: resellerId, cidade: city, produto: productId }} />
      <Card>
        <form className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <input type="hidden" name="de" value={period.from} />
          <input type="hidden" name="ate" value={period.to} />
          <div>
            <Label htmlFor="f-motoboy">Motoboy</Label>
            <Select key={`m${resellerId}`} id="f-motoboy" name="motoboy" defaultValue={resellerId ?? ""}>
              <option value="">Todos</option>
              {options.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="f-cidade">Cidade</Label>
            <Select key={`c${city}`} id="f-cidade" name="cidade" defaultValue={city ?? ""}>
              <option value="">Todas</option>
              {options.cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="f-produto">Produto</Label>
            <Select key={`p${productId}`} id="f-produto" name="produto" defaultValue={productId ?? ""}>
              <option value="">Todos</option>
              {options.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="brand" className="min-h-11">
              Filtrar
            </Button>
            {filtered && (
              <Link
                href={`/br-mobile/resultados?de=${period.from}&ate=${period.to}`}
                className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-semibold text-foreground hover:bg-surface-hover"
              >
                Limpar
              </Link>
            )}
          </div>
        </form>
      </Card>

      <section aria-label="Resumo" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Vendido" value={formatBRL(r.revenue)} tone="blue" icon={Receipt}>
          <p className="mt-1 text-xs text-text-secondary">
            {r.sales === 1 ? "1 venda" : `${r.sales} vendas`} · {r.units} un.
          </p>
        </StatTile>
        <StatTile label="Ganho dos motoboys" value={formatBRL(r.gain)} tone="violet" icon={HandCoins} />
        <StatTile label="Custo das mercadorias" value={formatBRL(r.cost)} tone="amber" icon={Package} />
        <StatTile label="Margem antes das taxas" value={formatBRL(r.profit)} tone={r.profit < 0 ? "red" : "green"} icon={Wallet}>
          <p className="mt-1 text-xs text-text-secondary">Parte da Eficaz BR menos o custo</p>
        </StatTile>
        <StatTile label="Taxa da maquininha" value={formatBRL(r.fees.fee)} tone="amber" icon={CreditCard}>
          <p className="mt-1 text-xs text-text-secondary">{r.fees.missing.length > 0 ? `Falta a taxa de ${r.fees.missing.join(" e ")}` : "Estimada pelas taxas cadastradas"}</p>
        </StatTile>
        <StatTile label="Perdas a custo" value={formatBRL(r.lostCost)} tone={r.lostCost > 0 ? "red" : "teal"} icon={TriangleAlert}>
          <p className="mt-1 text-xs text-text-secondary">
            {r.lostUnits} un. · cobrado deles {formatBRL(r.lossesCharged)}
          </p>
        </StatTile>
        <StatTile label="Resultado após custos conhecidos" value={formatBRL(r.finalProfit)} tone={r.finalProfit < 0 ? "red" : "green"} icon={Banknote}>
          <p className="mt-1 text-xs text-text-secondary">Já com taxas e perdas</p>
        </StatTile>
      </section>

      {r.unitsWithoutCost > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
          {r.unitsWithoutCost} un. vendidas estavam sem custo no cadastro. O resultado real é menor do que aparece aqui.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <SectionTitle icon={Trophy}>Ranking dos motoboys (por valor vendido)</SectionTitle>
          {r.resellers.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda no período.</p>
          ) : (
            <ol className="divide-y divide-border text-sm">
              {r.resellers.map((p, i) => (
                <li key={p.resellerId}>
                  <Link href={`/br-mobile/${p.resellerId}`} className="flex items-center gap-3 rounded-lg py-3 hover:bg-surface-hover">
                    <RankBadge position={i + 1} />
                    <PersonPhoto url={p.photoUrl} name={p.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-foreground">{p.name}</span>
                      <span className="block text-text-secondary">
                        {p.code} · {p.sales === 1 ? "1 venda" : `${p.sales} vendas`} · {p.units} un.
                      </span>
                      <span className="block text-text-secondary">
                        Ganho {formatBRL(p.gain)} · margem da loja {formatBRL(p.profit)}
                      </span>
                    </span>
                    <span className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatBRL(p.revenue)}</span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <SectionTitle icon={ShoppingBag}>Produtos mais vendidos</SectionTitle>
          {r.products.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda no período.</p>
          ) : (
            <ol className="divide-y divide-border text-sm">
              {r.products.slice(0, 15).map((p, i) => (
                <li key={p.productId} className="flex items-center gap-3 py-3">
                  <RankBadge position={i + 1} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-foreground">{p.name}</span>
                    <span className="block text-text-secondary">
                      {p.units} un. · margem da loja {formatBRL(p.profit)}
                    </span>
                  </span>
                  <span className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatBRL(p.revenue)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        {displays && (
          <Card>
            <SectionTitle icon={Layers}>Motoboys e expositores juntos</SectionTitle>
            <table className="w-full text-sm">
              <thead className="border-b border-border text-left text-text-secondary">
                <tr>
                  <th className="py-2 font-medium">Modalidade</th>
                  <th className="py-2 text-right font-medium">Vendido</th>
                  <th className="py-2 text-right font-medium">Margem antes das taxas</th>
                </tr>
              </thead>
              <tbody className="tabular-nums text-foreground">
                {(
                  [
                    ["Motoboys", r.revenue, r.profit],
                    ["Expositores", displays.revenue, displays.grossProfit],
                    ["Total", r.revenue + displays.revenue, r.profit + displays.grossProfit],
                  ] as const
                ).map(([label, revenue, profit]) => (
                  <tr key={label} className="border-b border-border last:border-0 last:font-bold">
                    <td className="py-3">{label}</td>
                    <td className="py-3 text-right">{formatBRL(revenue)}</td>
                    <td className="py-3 text-right">{formatBRL(profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        <Card>
          <SectionTitle icon={Calculator}>Como a conta é feita</SectionTitle>
          <ul className="space-y-2 text-sm text-foreground">
            <li>
              <strong>Margem antes das taxas</strong> = vendido − ganho dos motoboys − custo das mercadorias.
            </li>
            <li>
              <strong>Resultado após custos conhecidos</strong> = margem − taxa da maquininha − perdas a custo + perdas cobradas deles.
            </li>
            <li>Não é lucro líquido: aluguel, salários e impostos não entram. Venda cancelada não conta.</li>
            <li>A taxa é estimada e sai só da parte da Eficaz BR, nunca do ganho do motoboy.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
