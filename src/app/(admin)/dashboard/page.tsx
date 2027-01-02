import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeftRight,
  Bell,
  BadgePercent,
  Boxes,
  ChartColumn,
  Clock,
  PiggyBank,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Tags,
  Ticket,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { clsx } from "@/lib/clsx";
import { formatBRL, formatDate, todayISO } from "@/lib/format";
import {
  canManageEmployeeLedger,
  canManageProducts,
  canManageProtecaoEficaz,
  canManageStock,
  canReviewPdvNotices,
  canSell,
  canViewDashboard,
  canViewPendingCashReviews,
  canViewReports,
} from "@/lib/permissions";
import { isOutOfStock, needsRestock, stockStatusLabel } from "@/modules/products/stock-status";
import { getOpenCashRegister } from "@/modules/cash/cash-service";
import { listEmployeesOwingPurchases } from "@/modules/employees/employee-ledger-service";
import { getStatusBarData } from "@/modules/status-bar/status-bar-service";
import { getOnlineOrdersOverview } from "@/modules/orders/online-orders-overview";
import { getPdvNoticesOverview } from "@/modules/pdv-notices/pdv-notice-service";
import { parseCustomPeriod } from "@/lib/custom-period";
import { PeriodFilter } from "@/components/admin/period-filter";
import { getDashboardSales } from "@/modules/dashboard/dashboard-service";
import { DASHBOARD_PERIODS, percentChange, resolveDashboardPeriod } from "@/modules/dashboard/dashboard-metrics";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ShareBar } from "@/components/admin/stat-card";
import { AlertsPanel, type DashboardAlert } from "./alerts-panel";
import { RankBadge, SectionTitle, StatTile, type StatTone } from "./dashboard-ui";
import { OnlineOrdersPanel } from "./online-orders-panel";
import { PdvNoticesBoards } from "./pdv-notices-card";
import { HourlySalesChart } from "./hourly-sales-chart";

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Quantos produtos a repor aparecem ao abrir o aviso; o resto fica na tela de Estoque. */
const RESTOCK_PREVIEW = 8;

function Change({ current, previous, base }: { current: number; previous: number; base: string }) {
  const change = percentChange(current, previous);
  if (change === null) return <p className="mt-1 text-xs text-text-secondary">Sem comparação</p>;
  return (
    <p className="mt-1 text-xs text-text-secondary">
      <span className={clsx("font-semibold", change > 0 && "text-success", change < 0 && "text-danger")}>
        {change > 0 ? "▲ +" : change < 0 ? "▼ " : ""}
        {change}%
      </span>{" "}
      vs. {base}
    </p>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string | string[]; de?: string; ate?: string }>;
}) {
  const user = await requireUser();
  if (!canViewDashboard(user.role)) redirect("/pdv");

  const query = await searchParams;
  const period = resolveDashboardPeriod(query.periodo);
  const custom = parseCustomPeriod(query.de, query.ate);
  const { tenantId, role } = user;
  const showFinancials = canViewReports(role);
  const showStockLink = canManageStock(role);

  const [sales, pending, register, totalProducts, activeProducts, employeesOwing, cashReviews, protections, orders, notices] =
    await Promise.all([
      getDashboardSales(tenantId, custom ?? period.days),
      getStatusBarData(tenantId, role),
      getOpenCashRegister(tenantId),
      prisma.product.count({ where: { tenantId } }),
      prisma.product.findMany({
        where: { tenantId, active: true },
        select: { id: true, name: true, stockQty: true, minStock: true },
      }),
      canManageEmployeeLedger(role) ? listEmployeesOwingPurchases(tenantId) : [],
      canViewPendingCashReviews(role)
        ? prisma.cashRegister.count({ where: { tenantId, status: "PENDING_REVIEW" } })
        : 0,
      canManageProtecaoEficaz(role) ? prisma.protecaoEficaz.count({ where: { tenantId, status: "PENDING" } }) : 0,
      canSell(role) ? getOnlineOrdersOverview(tenantId) : null,
      canReviewPdvNotices(role) ? getPdvNoticesOverview(tenantId) : null,
    ]);

  const { current, previous } = sales;
  const isToday = !custom && period.days === 1;
  const base = isToday ? "ontem" : "anterior";

  const stats: {
    label: string;
    value: string;
    tone: StatTone;
    icon: LucideIcon;
    compare?: [number, number];
    note?: string;
    restricted?: boolean;
  }[] = [
    {
      label: "Faturamento",
      tone: "green",
      icon: TrendingUp,
      value: formatBRL(current.revenue),
      compare: [current.revenue, previous.revenue],
      restricted: true,
    },
    {
      label: "Lucro bruto",
      tone: "teal",
      icon: PiggyBank,
      value: formatBRL(current.grossProfit),
      compare: [current.grossProfit, previous.grossProfit],
      restricted: true,
    },
    {
      label: "Vendas",
      tone: "blue",
      icon: ShoppingCart,
      value: String(current.salesCount),
      compare: [current.salesCount, previous.salesCount],
    },
    {
      label: "Ticket médio",
      tone: "violet",
      icon: Ticket,
      value: formatBRL(current.averageTicket),
      compare: [current.averageTicket, previous.averageTicket],
      restricted: true,
    },
    { label: "Itens vendidos", tone: "amber", icon: Boxes, value: String(sales.itemsSold) },
    { label: "Trocas por defeito", tone: "red", icon: RefreshCw, value: String(sales.exchangedItems) },
    {
      label: "Total em descontos",
      tone: "red",
      icon: BadgePercent,
      value: formatBRL(sales.discounts.amount),
      note: "Deixou de ganhar",
      restricted: true,
    },
    {
      label: "Descontos dados",
      tone: "amber",
      icon: Tags,
      value: String(sales.discounts.count),
      restricted: true,
    },
  ];
  const visibleStats = stats.filter((stat) => showFinancials || !stat.restricted);

  const shortcuts: {
    code: string;
    label: string;
    hint: string;
    href: string;
    icon: LucideIcon;
    visible: boolean;
  }[] = [
    { code: "A3.1", label: "Iniciar venda", hint: "Abrir o PDV", href: "/pdv", icon: ShoppingCart, visible: canSell(role) },
    { code: "A3.2", label: "Caixa", hint: "Abrir / Fechar", href: "/caixa", icon: Wallet, visible: canSell(role) },
    { code: "A3.3", label: "Estoque", hint: "Consultar", href: "/estoque", icon: Boxes, visible: showStockLink },
    { code: "A3.4", label: "Troca", hint: "Por defeito", href: "/vendas/buscar", icon: ArrowLeftRight, visible: canSell(role) },
    { code: "A3.5", label: "Vendas", hint: "Consultar", href: "/vendas", icon: ChartColumn, visible: canSell(role) },
    { code: "A3.9", label: "Pedidos online", hint: "Do site", href: "/pedidos", icon: ShoppingBag, visible: canSell(role) },
    { code: "A3.6", label: "Ponto", hint: "Colaboradores", href: "/ponto", icon: Clock, visible: true },
    { code: "A3.7", label: "Clientes", hint: "Cadastrar / Buscar", href: "/clientes", icon: Users, visible: true },
    { code: "A3.8", label: "Produtos", hint: "Cadastrar / Editar", href: "/produtos", icon: Tag, visible: canManageProducts(role) },
  ];

  // Esgotado antes de "estoque baixo": a prévia mostra primeiro o mais grave.
  const restock = activeProducts
    .filter(needsRestock)
    .sort((a, b) => Number(isOutOfStock(b)) - Number(isOutOfStock(a)) || a.name.localeCompare(b.name, "pt-BR"));
  const outOfStock = restock.filter(isOutOfStock).length;

  const alerts: DashboardAlert[] = [];
  const { fiado, creditoEficaz, repairs } = pending;

  if (fiado && fiado.overdueCustomers > 0) {
    alerts.push({
      key: "fiado",
      tone: "danger",
      title: `Fiado vencido: ${plural(fiado.overdueCustomers, "cliente", "clientes")}`,
      detail: `${formatBRL(fiado.totalOverdue)} para receber`,
      href: "/fiado",
    });
  }
  if (creditoEficaz && creditoEficaz.overdueCustomers > 0) {
    alerts.push({
      key: "credito-atraso",
      tone: "danger",
      title: `Crédito Eficaz em atraso: ${plural(creditoEficaz.overdueCustomers, "cliente", "clientes")}`,
      detail: `${formatBRL(creditoEficaz.totalOverdue)} para receber`,
      href: "/credito-eficaz",
    });
  }
  if (restock.length > 0) {
    alerts.push({
      key: "estoque",
      tone: outOfStock > 0 ? "danger" : "warning",
      title: `Produtos a repor: ${restock.length}`,
      detail: outOfStock > 0 ? plural(outOfStock, "esgotado", "esgotados") : "Estoque baixo",
      href: showStockLink ? "/estoque" : undefined,
      linkLabel: "Ver estoque",
      items: restock.slice(0, RESTOCK_PREVIEW).map((p) => ({
        key: p.id,
        label: p.name,
        value: `${p.stockQty} un. · ${stockStatusLabel(p)}`,
      })),
      footer: `${
        restock.length > RESTOCK_PREVIEW ? `Mostrando ${RESTOCK_PREVIEW} de ${restock.length}. ` : ""
      }${plural(totalProducts, "produto cadastrado", "produtos cadastrados")} no total.`,
    });
  }
  if (employeesOwing.length > 0) {
    alerts.push({
      key: "colaboradores",
      tone: "warning",
      title: `Colaboradores devendo mercadoria: ${employeesOwing.length}`,
      detail: `${formatBRL(employeesOwing.reduce((sum, e) => sum + e.total, 0))} no total`,
      href: "/colaboradores",
      linkLabel: "Ver em Colaboradores",
      items: employeesOwing.map((e) => ({
        key: e.userId,
        label: `${e.name} · ${plural(e.count, "lançamento", "lançamentos")} desde ${formatDate(e.oldestAt)}`,
        value: formatBRL(e.total),
      })),
    });
  }
  if (cashReviews > 0) {
    alerts.push({
      key: "caixa-revisao",
      tone: "warning",
      title: `Caixa aguardando revisão: ${cashReviews}`,
      href: "/caixa",
    });
  }
  if (repairs && repairs.ready + repairs.awaitingApproval > 0) {
    alerts.push({
      key: "assistencia",
      tone: "warning",
      title: `Assistência: ${plural(repairs.ready + repairs.awaitingApproval, "OS pendente", "OS pendentes")}`,
      detail: [
        repairs.ready > 0 && `${plural(repairs.ready, "pronta", "prontas")} para retirar`,
        repairs.awaitingApproval > 0 && `${repairs.awaitingApproval} aguardando aprovação`,
      ]
        .filter(Boolean)
        .join(" · "),
      href: "/assistencia-tecnica",
    });
  }
  if (creditoEficaz && creditoEficaz.pendingApplications > 0) {
    alerts.push({
      key: "credito-novo",
      tone: "warning",
      title: `Solicitações de Crédito Eficaz: ${creditoEficaz.pendingApplications}`,
      href: "/credito-eficaz",
    });
  }
  if (protections > 0) {
    alerts.push({
      key: "protecao",
      tone: "warning",
      title: `Proteção Eficaz para analisar: ${protections}`,
      href: "/protecao-eficaz",
    });
  }
  if (pending.convenioSignups) {
    alerts.push({
      key: "convenio",
      tone: "warning",
      title: `Cadastros de convênio pendentes: ${pending.convenioSignups}`,
      href: "/pdv",
    });
  }

  const topSellerTotal = sales.bySeller[0]?.total ?? 0;

  // `data-mve` = código do Mapa Visual Eficaz (A2–A7). São identificadores
  // permanentes: a posição na tela pode mudar, o código não.
  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        description={custom ? `Período escolhido · ${sales.periodLabel}` : `${period.label} · ${sales.periodLabel}`}
        actions={
          <>
            {canSell(role) && (
              <Link
                href="/pdv"
                className="flex min-h-10 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover"
              >
                <ShoppingCart aria-hidden="true" className="h-4 w-4" />
                Iniciar venda
              </Link>
            )}
            <div
              className={clsx(
                "flex min-h-10 items-center rounded-lg border px-3 text-sm text-foreground",
                register ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10"
              )}
            >
              {register ? "Caixa aberto" : "Caixa fechado"}
              {canSell(role) && (
                <Link href="/caixa" className="ml-2 font-medium underline">
                  {register ? "ver caixa" : "abrir caixa"}
                </Link>
              )}
            </div>
            <nav aria-label="Período" className="flex rounded-lg border border-border bg-surface p-1">
              {DASHBOARD_PERIODS.map((option) => (
                <Link
                  key={option.param}
                  href={option.days === 1 ? "/dashboard" : `/dashboard?periodo=${option.param}`}
                  aria-current={!custom && option.days === period.days ? "page" : undefined}
                  className={clsx(
                    "flex min-h-8 items-center rounded-md px-3 text-sm font-medium",
                    !custom && option.days === period.days
                      ? "bg-brand text-brand-contrast"
                      : "text-text-secondary hover:bg-surface-hover"
                  )}
                >
                  {option.label}
                </Link>
              ))}
            </nav>
          </>
        }
      />
      <PeriodFilter period={custom} today={todayISO()} drop={["periodo"]} />

      <section data-mve="A2" aria-label="Indicadores principais">
        <div
          className={clsx(
            "grid grid-cols-2 gap-3",
            visibleStats.length > 3 ? "lg:grid-cols-4" : "md:grid-cols-3"
          )}
        >
          {visibleStats.map((stat) => (
            <StatTile key={stat.label} label={stat.label} value={stat.value} tone={stat.tone} icon={stat.icon}>
              {stat.compare && <Change current={stat.compare[0]} previous={stat.compare[1]} base={base} />}
              {stat.note && <p className="mt-1 text-xs text-text-secondary">{stat.note}</p>}
            </StatTile>
          ))}
        </div>
        <p className="mt-2 text-xs text-text-secondary">
          {custom
            ? "Vendas do PDV. A comparação é com o mesmo número de dias logo antes."
            : `Vendas do PDV. A comparação vai só até este mesmo horário ${isToday ? "de ontem" : "do período anterior"}.`}
        </p>
      </section>

      {/* Com as mensagens: Pedidos estreito, um quadro por canal e os avisos embaixo, na largura toda. */}
      <div
        className={clsx(
          "grid grid-cols-1 gap-4",
          notices
            ? "lg:grid-cols-2 min-[87.5rem]:grid-cols-[minmax(0,0.8fr)_repeat(3,minmax(0,1fr))]"
            : "xl:grid-cols-3"
        )}
      >
        {orders && (
          <OnlineOrdersPanel initial={orders} compact={notices !== null} className={clsx(!notices && "xl:col-span-2")} />
        )}
        {notices && <PdvNoticesBoards initial={notices} />}

        <Card data-mve="A7" className={clsx(notices && "col-span-full")}>
          <SectionTitle icon={Bell}>Avisos e pendências{alerts.length > 0 && ` (${alerts.length})`}</SectionTitle>
          <AlertsPanel alerts={alerts} wide={notices !== null} />
        </Card>

        {/* No computador o menu fixo já tem estes atalhos; no celular ele fica
            escondido. Quem não acessa pedidos continua com o quadro inteiro. */}
        <Card data-mve="A3" className={orders ? "md:hidden" : "xl:order-first xl:col-span-2"}>
          <SectionTitle icon={Zap}>Acessos rápidos</SectionTitle>
          {/* "Iniciar venda" ocupa dois espaços: é a ação mais usada e fecha as fileiras. */}
          <nav aria-label="Acessos rápidos" className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            {shortcuts
              .filter((s) => s.visible)
              .map(({ code, label, hint, href, icon: Icon }) => {
                const primary = code === "A3.1";
                return (
                  <Link
                    key={code}
                    data-mve={code}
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
                );
              })}
          </nav>
        </Card>
      </div>

      <div className={clsx("grid grid-cols-1 gap-4 lg:grid-cols-2", showFinancials && "xl:grid-cols-3")}>
        <Card data-mve="A5">
          <SectionTitle icon={Trophy}>Produtos mais vendidos</SectionTitle>
          {sales.topProducts.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda neste período ainda.</p>
          ) : (
            <ol className="divide-y divide-border text-sm">
              {sales.topProducts.map((product, index) => (
                <li key={product.name} className="flex items-center gap-3 py-2 first:pt-0">
                  <RankBadge position={index + 1} />
                  <span className="min-w-0 flex-1 text-foreground">{product.name}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-foreground">{product.quantity} un.</span>
                </li>
              ))}
            </ol>
          )}
          {showFinancials && (
            <Link href="/relatorios/produtos" className="mt-3 inline-block text-sm text-text-secondary underline">
              Ver faturamento e margem por produto
            </Link>
          )}
        </Card>

        <Card data-mve="A6">
          <SectionTitle icon={ChartColumn}>
            Vendas por hora{sales.days > 1 && ` (${sales.days} dias)`}
          </SectionTitle>
          <HourlySalesChart buckets={sales.byHour} showMoney={showFinancials} />
        </Card>

        {showFinancials && (
          <Card data-mve="A4">
            <SectionTitle icon={Users}>Vendas por colaborador</SectionTitle>
            {sales.bySeller.length === 0 ? (
              <p className="text-sm text-text-secondary">Nenhuma venda neste período ainda.</p>
            ) : (
              <ol className="space-y-3 text-sm">
                {sales.bySeller.map((seller, index) => (
                  <li key={seller.sellerId} className="flex items-center gap-3">
                    <RankBadge position={index + 1} />
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="min-w-0 text-foreground">{seller.name}</span>
                        <span className="shrink-0 tabular-nums text-text-secondary">
                          {plural(seller.count, "venda", "vendas")} ·{" "}
                          <span className="font-semibold text-foreground">{formatBRL(seller.total)}</span>
                        </span>
                      </div>
                      <ShareBar value={seller.total} max={topSellerTotal} />
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
