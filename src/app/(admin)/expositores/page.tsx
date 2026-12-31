import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import {
  Archive,
  Bell,
  ChartColumn,
  ChevronRight,
  CircleCheck,
  Clock,
  Globe,
  Map as MapIcon,
  MapPin,
  Package,
  PackageOpen,
  PiggyBank,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  Warehouse,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { clsx } from "@/lib/clsx";
import { currentMonthStartISO, formatBRL, formatDate, monthRange } from "@/lib/format";
import { ShareBar } from "@/components/admin/stat-card";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CopyField } from "@/components/ui/copy-field";
import {
  getDisplayIndicators,
  getDisplaySalesPeriods,
  getDisplaysOverview,
  getFinancialAlerts,
} from "@/modules/displays/display-service";
import { hasDisplayCashAccess } from "@/modules/displays/display-cash-service";
import { summarizeSalesPeriods } from "@/modules/displays/sales-periods";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { prisma } from "@/lib/prisma";
import { AlertsPanel, type DashboardAlert } from "../dashboard/alerts-panel";
import { RankBadge, SectionTitle, StatTile, type StatTone } from "../dashboard/dashboard-ui";
import { CostToggle, CostValue, CostVisibilityProvider } from "./cost-visibility";
import { NoDisplayPermission } from "./no-permission";
import { DISPLAY_STATUS_BADGE, DISPLAY_STATUS_LABELS, RESELLER_STATUS_LABELS } from "./labels";

/** Dias sem acerto a partir dos quais o expositor merece uma visita. */
const VISIT_ALERT_DAYS = 15;
/** Quantos expositores aparecem em "Visitar primeiro" e no ranking. */
const PREVIEW = 5;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type DisplayRow = Awaited<ReturnType<typeof getDisplaysOverview>>["displays"][number];

function needsVisit(d: DisplayRow) {
  const days = d.daysSinceSettlement;
  return d.status === "INSTALLED" && d.units > 0 && (days === null || days >= VISIT_ALERT_DAYS);
}

function settlementAge(days: number | null) {
  if (days === null) return "Nunca teve acerto";
  if (days <= 0) return "Acerto feito hoje";
  return `Último acerto há ${plural(days, "dia", "dias")}`;
}

export default async function ExpositoresPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  // O ranking usa os Indicadores, que são só do Administrador.
  const isAdmin = user.role === "ADMIN";
  const showCost = canViewProductCost(user.role);
  const month = monthRange(currentMonthStartISO());

  const [{ displays, totals, resellerCounts }, openRequests, financialAlerts, newClosings, indicators, salesByDisplay, hasCash] =
    await Promise.all([
      getDisplaysOverview(user.tenantId),
      prisma.restockRequest.count({ where: { tenantId: user.tenantId, reseller: { channel: "DISPLAY" }, status: { in: ["OPEN", "PARTIAL"] } } }),
      getFinancialAlerts(user.tenantId),
      listStoreCashClosings(user.tenantId, { onlyPending: true, take: 200 }),
      isAdmin ? getDisplayIndicators(user.tenantId, month.start, month.end) : null,
      getDisplaySalesPeriods(user.tenantId),
      hasDisplayCashAccess(user),
    ]);
  const noSales = summarizeSalesPeriods([]);

  // Mesmo link do card "Portal do Representante" na página de cada expositor.
  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const portalLoginUrl = `${proto}://${host}/representante/entrar`;

  const installed = displays.filter((d) => d.status === "INSTALLED");
  // Quem nunca teve acerto vem antes; depois, o que está há mais tempo sem visita.
  const toVisit = displays
    .filter(needsVisit)
    .sort((a, b) => (b.daysSinceSettlement ?? Number.MAX_SAFE_INTEGER) - (a.daysSinceSettlement ?? Number.MAX_SAFE_INTEGER));
  const ranking = (indicators?.displays ?? [])
    .filter((d) => d.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, PREVIEW);

  const stats: { label: string; value: string; hint: ReactNode; tone: StatTone; icon: LucideIcon }[] = [
    {
      label: "Mercadoria nos expositores",
      value: formatBRL(totals.retailValue),
      hint: showCost ? (
        <>
          {totals.units} un. · custo <CostValue>{formatBRL(totals.costValue)}</CostValue>
        </>
      ) : (
        `${totals.units} un.`
      ),
      tone: "green",
      icon: Package,
    },
    {
      label: "A receber dos revendedores",
      value: formatBRL(totals.pendingAmount),
      hint: plural(totals.pendingCount, "acerto em aberto", "acertos em aberto"),
      tone: "amber",
      icon: Wallet,
    },
    {
      label: "Repasse ainda sem acerto",
      value: formatBRL(totals.unsettledPdvTransfer),
      hint: `${plural(totals.unsettledPdvSales, "venda", "vendas")} do portal, já sem o cartão`,
      tone: "violet",
      icon: Clock,
    },
    {
      label: "Vendido no mês (bruto)",
      value: formatBRL(totals.monthGross),
      hint: `${totals.monthItems} un. já acertadas`,
      tone: "blue",
      icon: TrendingUp,
    },
    {
      label: "Líquido do mês para a loja",
      value: formatBRL(totals.monthNet),
      hint: "Já sem a comissão. Falta tirar o custo",
      tone: "teal",
      icon: PiggyBank,
    },
  ];

  const situations: { label: string; count: number; icon: LucideIcon; on: string; ink: string }[] = [
    {
      label: "Instalados",
      count: installed.length,
      icon: MapPin,
      on: "border-green-500/60 bg-green-500/15",
      ink: "text-green-300",
    },
    {
      label: "Na loja",
      count: displays.filter((d) => d.status === "AVAILABLE").length,
      icon: Warehouse,
      on: "border-sky-500/60 bg-sky-500/15",
      ink: "text-sky-300",
    },
    {
      label: "Instalados sem mercadoria",
      count: installed.filter((d) => d.units === 0).length,
      icon: PackageOpen,
      on: "border-red-500/60 bg-red-500/15",
      ink: "text-red-300",
    },
    {
      label: "Aposentados",
      count: displays.filter((d) => d.status === "RETIRED").length,
      icon: Archive,
      on: "border-violet-500/60 bg-violet-500/15",
      ink: "text-violet-300",
    },
  ];

  const alerts: DashboardAlert[] = financialAlerts.map((a) => ({
    key: a.id,
    tone: a.overdue || a.overLimit ? "danger" : "warning",
    title: a.name,
    detail: [
      a.overdue && `Acerto vencido: ${formatBRL(a.overdueAmount)}`,
      a.overLimit
        ? `Limite excedido: ${formatBRL(a.exposure)} de ${formatBRL(a.creditLimit ?? 0)}`
        : a.nearLimit && `Perto do limite: ${formatBRL(a.exposure)} de ${formatBRL(a.creditLimit ?? 0)}`,
    ]
      .filter(Boolean)
      .join(" · "),
    href: `/expositores/revendedores/${a.id}`,
  }));
  if (newClosings.length > 0) {
    const sold = newClosings.reduce((acc, c) => acc + c.total, 0);
    const card = newClosings.reduce((acc, c) => acc + c.debitTotal + c.creditTotal, 0);
    alerts.push({
      key: "fechamentos",
      tone: "warning",
      title: `Fechamentos de caixa para conferir: ${newClosings.length}`,
      detail: `${[...new Set(newClosings.map((c) => c.resellerName))].join(", ")} · ${formatBRL(sold)} vendidos, ${formatBRL(card)} no cartão`,
      href: "/expositores/fechamentos",
    });
  }
  if (openRequests > 0) {
    alerts.push({
      key: "reposicao",
      tone: "warning",
      title: `Pedidos de reposição aguardando: ${openRequests}`,
      href: "/expositores/pedidos",
    });
  }

  const shortcuts: { label: string; hint: string; href: string; icon: LucideIcon; primary?: boolean }[] = [
    { label: "Novo expositor", hint: "Cadastrar", href: "/expositores/novo", icon: Plus, primary: true },
    ...(hasCash ? [{ label: "Caixa", hint: "Dos expositores", href: "/expositores/caixa", icon: Wallet }] : []),
    ...(user.role === "ADMIN" ? [{ label: "Patrimônio", hint: "Com cada um", href: "/expositores/patrimonio", icon: ShieldCheck }] : []),
    { label: "Mapa", hint: "Ver os pontos", href: "/expositores/mapa", icon: MapIcon },
    ...(isAdmin
      ? [{ label: "Indicadores", hint: "Resultado e retorno", href: "/expositores/indicadores", icon: ChartColumn }]
      : []),
    { label: "Reposição", hint: "Pedidos", href: "/expositores/pedidos", icon: RefreshCw },
    { label: "Fechamentos", hint: "De caixa", href: "/expositores/fechamentos", icon: ShoppingCart },
    { label: "Preços", hint: "Tabela", href: "/expositores/tabela-precos", icon: Tag },
    { label: "Revendedores", hint: "Cadastrar / Buscar", href: "/expositores/revendedores", icon: Users },
  ];

  return (
    <CostVisibilityProvider>
      <div className="space-y-4">
        <div data-mve="R1">
          <PageHeader
            title="Expositores"
            description="Mercadoria em consignação nos pontos parceiros: carga, visita, acerto e recebimento."
            actions={
              <Link
                href="/expositores/novo"
                className="hidden min-h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover md:flex"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                Novo expositor
              </Link>
            }
          />
        </div>

        <section data-mve="R2" aria-label="Indicadores principais">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {stats.map((stat, index) => (
              <div key={stat.label} className={clsx("grid", index === 0 && "col-span-2 md:col-span-1")}>
                <StatTile label={stat.label} value={stat.value} tone={stat.tone} icon={stat.icon}>
                  <p className="mt-1 text-xs text-text-secondary">{stat.hint}</p>
                  {index === 0 && showCost && <CostToggle className="mt-2" />}
                </StatTile>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-text-secondary">
            Bruto e líquido do mês contam só o que já teve acerto. O que falta acertar está em “Repasse ainda sem
            acerto”.
          </p>
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <Card data-mve="R6" className={clsx(toVisit.length > 0 && "border-amber-400/70")}>
            <SectionTitle icon={Store}>Situação dos expositores</SectionTitle>
            <div
              className={clsx(
                "flex min-h-20 items-center gap-4 rounded-xl border p-4",
                toVisit.length > 0
                  ? "border-amber-300 bg-gradient-to-br from-amber-300 to-amber-500 text-brand-contrast"
                  : "border-success/40 bg-success/10 text-foreground"
              )}
            >
              {toVisit.length > 0 ? (
                <span className="text-6xl font-black leading-none tabular-nums">{toVisit.length}</span>
              ) : (
                <CircleCheck aria-hidden="true" className="h-10 w-10 shrink-0 text-success" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-bold leading-tight">
                  {toVisit.length === 0
                    ? "Nenhum expositor para visitar"
                    : toVisit.length === 1
                      ? "expositor para visitar"
                      : "expositores para visitar"}
                </span>
                {toVisit.length > 0 && (
                  <span className="block text-sm font-medium">
                    Há {VISIT_ALERT_DAYS} dias ou mais sem acerto, ou nunca acertados
                  </span>
                )}
              </span>
            </div>

            <ul className="mt-2 grid grid-cols-2 gap-2">
              {situations.map(({ label, count, icon: Icon, on, ink }) => (
                <li
                  key={label}
                  className={clsx(
                    "flex min-h-14 items-center gap-2 rounded-xl border px-2.5 py-2",
                    count > 0 ? on : "border-border bg-surface-elevated"
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    className={clsx("h-5 w-5 shrink-0", count > 0 ? ink : "text-text-secondary")}
                  />
                  <span className="text-2xl font-bold tabular-nums text-foreground">{count}</span>
                  <span className="min-w-0 text-xs leading-tight text-foreground">{label}</span>
                </li>
              ))}
            </ul>

            {toVisit.length > 0 && (
              <div className="mt-4">
                <p className="mb-1 text-sm font-semibold text-foreground">Visitar primeiro</p>
                <ul className="divide-y divide-border">
                  {toVisit.slice(0, PREVIEW).map((d) => (
                    <li key={d.id}>
                      <Link
                        href={`/expositores/${d.id}`}
                        className="flex min-h-11 items-center gap-3 rounded-md px-1 py-1.5 text-sm hover:bg-surface-hover"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground">
                            {d.code}
                            {d.reseller && ` · ${d.reseller.name}`}
                          </span>
                          <span className="block text-xs text-text-secondary">
                            {settlementAge(d.daysSinceSettlement)}
                          </span>
                        </span>
                        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-secondary" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          <Card data-mve="R5">
            <SectionTitle icon={Bell}>Avisos e pendências{alerts.length > 0 && ` (${alerts.length})`}</SectionTitle>
            <AlertsPanel alerts={alerts} />
          </Card>

          <Card data-mve="R3" className="lg:col-span-2 xl:col-span-1">
            <SectionTitle icon={Zap}>Acessos rápidos</SectionTitle>
            <nav aria-label="Acessos rápidos de Expositores" className="grid grid-cols-2 gap-2 lg:grid-cols-4 xl:grid-cols-2">
              {shortcuts.map(({ label, hint, href, icon: Icon, primary }) => (
                <Link
                  key={href}
                  href={href}
                  className={clsx(
                    "flex min-h-24 flex-col items-center justify-center rounded-xl border px-1 py-2 text-center transition-colors duration-150",
                    primary
                      ? "col-span-2 border-brand bg-gradient-to-br from-green-500 to-lime-400 text-brand-contrast hover:from-green-400 hover:to-lime-300"
                      : "border-border bg-surface-elevated text-foreground hover:border-border-active hover:bg-surface-hover"
                  )}
                >
                  <Icon aria-hidden="true" className="mb-1.5 h-6 w-6 shrink-0" />
                  <span className="text-sm font-semibold">{label}</span>
                  <span className={clsx("text-xs", !primary && "text-text-secondary")}>{hint}</span>
                </Link>
              ))}
            </nav>
          </Card>
        </div>

        <section data-mve="R7" aria-labelledby="todos-expositores">
          <h2 id="todos-expositores" className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground">
            <Store aria-hidden="true" className="h-5 w-5 shrink-0 text-brand" />
            Todos os expositores ({displays.length})
          </h2>
          {displays.length > 0 && (
            <p className="-mt-2 mb-3 text-xs text-text-secondary">
              Vendas: só as registradas no portal pelo representante. Os 3 e 7 dias já incluem hoje.
            </p>
          )}
          {displays.length === 0 ? (
            <Card>
              <p className="text-sm text-text-secondary">
                Nenhum expositor cadastrado ainda. Cadastre o primeiro em “Novo expositor”.
              </p>
            </Card>
          ) : (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {displays.map((d) => {
                const visit = needsVisit(d);
                return (
                  <li
                    key={d.id}
                    className={clsx(
                      "flex flex-col rounded-xl border bg-surface p-4",
                      visit ? "border-amber-400/70" : "border-border"
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-lg font-bold text-foreground">{d.code}</p>
                        {d.name && <p className="text-sm text-text-secondary">{d.name}</p>}
                      </div>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1">
                        {visit && <Badge variant="warning">Visitar</Badge>}
                        <Badge variant={DISPLAY_STATUS_BADGE[d.status]}>{DISPLAY_STATUS_LABELS[d.status]}</Badge>
                      </div>
                    </div>

                    <div className="mt-2 text-sm">
                      {d.reseller ? (
                        <Link
                          href={`/expositores/revendedores/${d.reseller.id}`}
                          className="font-medium text-foreground underline"
                        >
                          {d.reseller.name}
                        </Link>
                      ) : (
                        <span className="text-text-secondary">Sem revendedor</span>
                      )}
                      {d.location && <p className="text-xs text-text-secondary">{d.location}</p>}
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-lg bg-surface-elevated px-3 py-2">
                        <dt className="text-xs text-text-secondary">Valor exposto</dt>
                        <dd className="font-bold tabular-nums text-foreground">{formatBRL(d.retailValue)}</dd>
                      </div>
                      <div className="rounded-lg bg-surface-elevated px-3 py-2">
                        <dt className="text-xs text-text-secondary">Unidades</dt>
                        <dd className="font-bold tabular-nums text-foreground">{d.units}</dd>
                      </div>
                      {showCost && (
                        <div className="col-span-2 rounded-lg bg-surface-elevated px-3 py-2">
                          <dt className="text-xs text-text-secondary">Quanto você gastou (custo real)</dt>
                          <dd className="font-bold tabular-nums text-foreground">
                            <span className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                <CostValue>{formatBRL(d.costValue)}</CostValue>
                              </span>
                              <CostToggle />
                            </span>
                            {d.missingCost > 0 && (
                              <span className="block text-xs font-medium text-warning">
                                Incompleto: {plural(d.missingCost, "produto", "produtos")} sem custo
                              </span>
                            )}
                          </dd>
                        </div>
                      )}
                    </dl>

                    <Link
                      href={`/expositores/${d.id}#vendas`}
                      className="mt-2 block rounded-lg border border-border bg-surface-elevated px-3 py-2 hover:border-border-active hover:bg-surface-hover"
                    >
                      <span className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
                        Vendas
                        <span className="flex items-center gap-1 text-xs font-medium text-text-secondary">
                          Ver como pagaram
                          <ChevronRight aria-hidden="true" className="h-4 w-4" />
                        </span>
                      </span>
                      <span className="mt-1 grid grid-cols-3 gap-2">
                        {(salesByDisplay.get(d.id) ?? noSales).map((p) => (
                          <span key={p.days} className="min-w-0">
                            <span className="block text-xs text-text-secondary">{p.label}</span>
                            <span
                              className={clsx(
                                "block text-sm font-bold tabular-nums",
                                p.sales > 0 ? "text-success" : "text-foreground"
                              )}
                            >
                              {formatBRL(p.total)}
                            </span>
                            <span className="block text-xs text-text-secondary">{plural(p.sales, "venda", "vendas")}</span>
                          </span>
                        ))}
                      </span>
                    </Link>

                    <div className="mt-auto flex items-center justify-between gap-3 pt-3">
                      <p className="text-xs text-text-secondary">
                        {settlementAge(d.daysSinceSettlement)}
                        {d.lastSettlementAt && ` (${formatDate(d.lastSettlementAt)})`}
                      </p>
                      <Link
                        href={`/expositores/${d.id}`}
                        aria-label={`Abrir ${d.code}`}
                        className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
                      >
                        Abrir
                        <ChevronRight aria-hidden="true" className="h-4 w-4" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className={clsx("grid grid-cols-1 gap-4 lg:grid-cols-2", indicators && "xl:grid-cols-3")}>
          {indicators && (
            <Card data-mve="R4">
              <SectionTitle icon={Trophy}>Quem mais vendeu no mês</SectionTitle>
              {ranking.length === 0 ? (
                <p className="text-sm text-text-secondary">Nenhuma venda nos expositores neste mês ainda.</p>
              ) : (
                <>
                  <ol className="space-y-3 text-sm">
                    {ranking.map((d, index) => (
                      <li key={d.displayId} className="flex items-center gap-3">
                        <RankBadge position={index + 1} />
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                            <Link href={`/expositores/${d.displayId}`} className="min-w-0 text-foreground hover:underline">
                              {d.code}
                              {d.resellerName && ` · ${d.resellerName}`}
                            </Link>
                            <span className="shrink-0 tabular-nums text-text-secondary">
                              {d.units} un. · <span className="font-semibold text-foreground">{formatBRL(d.revenue)}</span>
                            </span>
                          </div>
                          <ShareBar value={d.revenue} max={ranking[0].revenue} />
                        </div>
                      </li>
                    ))}
                  </ol>
                  <p className="mt-3 text-xs text-text-secondary">Conta todas as vendas do mês, com ou sem acerto.</p>
                </>
              )}
            </Card>
          )}

          <Card data-mve="R8">
            <SectionTitle icon={Users}>Revendedores</SectionTitle>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(RESELLER_STATUS_LABELS) as (keyof typeof RESELLER_STATUS_LABELS)[]).map((status) => (
                <Link
                  key={status}
                  href={`/expositores/revendedores?status=${status}`}
                  className="flex min-h-14 items-center gap-2.5 rounded-xl border border-border bg-surface-elevated px-3 py-2 hover:bg-surface-hover"
                >
                  <span className="text-2xl font-bold tabular-nums text-foreground">{resellerCounts[status] ?? 0}</span>
                  <span className="min-w-0 text-xs leading-tight text-foreground">{RESELLER_STATUS_LABELS[status]}</span>
                </Link>
              ))}
            </div>
          </Card>

          <Card>
            <SectionTitle icon={Globe}>Portal do Representante</SectionTitle>
            <p className="mb-3 text-sm text-text-secondary">
              Envie este link para o representante entrar no portal. O usuário e a senha de cada um são criados na
              página do expositor (botão “Abrir”).
            </p>
            <CopyField label="Link de acesso" value={portalLoginUrl} />
          </Card>
        </div>
      </div>
    </CostVisibilityProvider>
  );
}
