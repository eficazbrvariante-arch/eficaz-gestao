import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeftRight,
  Boxes,
  ChartColumn,
  Clock,
  ShoppingCart,
  Tag,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { clsx } from "@/lib/clsx";
import { formatBRL, formatDate } from "@/lib/format";
import {
  canManageEmployeeLedger,
  canManageProducts,
  canManageProtecaoEficaz,
  canManageStock,
  canSell,
  canViewDashboard,
  canViewPendingCashReviews,
  canViewReports,
} from "@/lib/permissions";
import { isOutOfStock, needsRestock, stockStatusLabel } from "@/modules/products/stock-status";
import { getOpenCashRegister } from "@/modules/cash/cash-service";
import { listEmployeesOwingPurchases } from "@/modules/employees/employee-ledger-service";
import { getStatusBarData } from "@/modules/status-bar/status-bar-service";
import { getDashboardSales } from "@/modules/dashboard/dashboard-service";
import { DASHBOARD_PERIODS, percentChange, resolveDashboardPeriod } from "@/modules/dashboard/dashboard-metrics";
import { Card, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ShareBar } from "@/components/admin/stat-card";
import { AlertsPanel, type DashboardAlert } from "./alerts-panel";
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
  searchParams: Promise<{ periodo?: string | string[] }>;
}) {
  const user = await requireUser();
  if (!canViewDashboard(user.role)) redirect("/pdv");

  const period = resolveDashboardPeriod((await searchParams).periodo);
  const { tenantId, role } = user;
  const showFinancials = canViewReports(role);
  const showStockLink = canManageStock(role);

  const [sales, pending, register, totalProducts, activeProducts, employeesOwing, cashReviews, protections] =
    await Promise.all([
      getDashboardSales(tenantId, period.days),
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
    ]);

  const { current, previous } = sales;
  const base = period.days === 1 ? "ontem" : "anterior";

  const stats: { label: string; value: string; compare?: [number, number]; restricted?: boolean }[] = [
    {
      label: "Faturamento",
      value: formatBRL(current.revenue),
      compare: [current.revenue, previous.revenue],
      restricted: true,
    },
    {
      label: "Lucro bruto",
      value: formatBRL(current.grossProfit),
      compare: [current.grossProfit, previous.grossProfit],
      restricted: true,
    },
    {
      label: "Vendas",
      value: String(current.salesCount),
      compare: [current.salesCount, previous.salesCount],
    },
    {
      label: "Ticket médio",
      value: formatBRL(current.averageTicket),
      compare: [current.averageTicket, previous.averageTicket],
      restricted: true,
    },
    { label: "Itens vendidos", value: String(sales.itemsSold) },
    { label: "Trocas por defeito", value: String(sales.exchangedItems) },
  ];
  const visibleStats = stats.filter((stat) => showFinancials || !stat.restricted);

  const shortcuts: { code: string; label: string; href: string; icon: LucideIcon; visible: boolean }[] = [
    { code: "A3.1", label: "Iniciar venda", href: "/pdv", icon: ShoppingCart, visible: canSell(role) },
    { code: "A3.2", label: "Caixa", href: "/caixa", icon: Wallet, visible: canSell(role) },
    { code: "A3.3", label: "Estoque", href: "/estoque", icon: Boxes, visible: showStockLink },
    { code: "A3.4", label: "Troca", href: "/vendas/buscar", icon: ArrowLeftRight, visible: canSell(role) },
    { code: "A3.5", label: "Vendas", href: "/vendas", icon: ChartColumn, visible: canSell(role) },
    { code: "A3.6", label: "Ponto", href: "/ponto", icon: Clock, visible: true },
    { code: "A3.7", label: "Clientes", href: "/clientes", icon: Users, visible: true },
    { code: "A3.8", label: "Produtos", href: "/produtos", icon: Tag, visible: canManageProducts(role) },
  ];

  // Esgotado antes de "estoque baixo": a prévia mostra primeiro o mais grave.
  const restock = activeProducts
    .filter(needsRestock)
    .sort((a, b) => Number(isOutOfStock(b)) - Number(isOutOfStock(a)) || a.name.localeCompare(b.name, "pt-BR"));
  const outOfStock = restock.filter(isOutOfStock).length;

  const alerts: DashboardAlert[] = [];
  const { fiado, creditoEficaz, repairs, onlineOrders } = pending;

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
  if (onlineOrders && onlineOrders.newCount > 0) {
    alerts.push({
      key: "pedidos",
      tone: "warning",
      title: `Pedidos online novos: ${onlineOrders.newCount}`,
      href: "/pedidos?status=NEW",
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
        description={`${period.label} · ${sales.periodLabel}`}
        actions={
          <>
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
                  aria-current={option.days === period.days ? "page" : undefined}
                  className={clsx(
                    "flex min-h-8 items-center rounded-md px-3 text-sm font-medium",
                    option.days === period.days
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

      <section data-mve="A2" aria-label="Indicadores principais">
        <div
          className={clsx(
            "grid grid-cols-2 gap-3 md:grid-cols-3",
            visibleStats.length > 3 && "xl:grid-cols-6"
          )}
        >
          {visibleStats.map((stat) => (
            <Card key={stat.label} className="p-4">
              <p className="text-sm text-text-secondary">{stat.label}</p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{stat.value}</p>
              {stat.compare && <Change current={stat.compare[0]} previous={stat.compare[1]} base={base} />}
            </Card>
          ))}
        </div>
        <p className="mt-2 text-xs text-text-secondary">
          Vendas do PDV. A comparação vai só até este mesmo horário{" "}
          {period.days === 1 ? "de ontem" : "do período anterior"}.
        </p>
      </section>

      <nav data-mve="A3" aria-label="Acessos rápidos" className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        {shortcuts
          .filter((s) => s.visible)
          .map(({ code, label, href, icon: Icon }) => (
            <Link
              key={code}
              data-mve={code}
              href={href}
              className={clsx(
                "flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-2 text-sm font-medium",
                code === "A3.1"
                  ? "border-brand bg-brand text-brand-contrast hover:bg-brand-hover"
                  : "border-border bg-surface text-foreground hover:bg-surface-hover"
              )}
            >
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
              {label}
            </Link>
          ))}
      </nav>

      <Card data-mve="A7">
        <CardTitle>Avisos e pendências{alerts.length > 0 && ` (${alerts.length})`}</CardTitle>
        <AlertsPanel alerts={alerts} />
      </Card>

      <div className={clsx("grid grid-cols-1 gap-4 lg:grid-cols-2", showFinancials && "xl:grid-cols-3")}>
        <Card data-mve="A6">
          <CardTitle>Vendas por hora{period.days > 1 && ` (soma dos ${period.days} dias)`}</CardTitle>
          <HourlySalesChart buckets={sales.byHour} showMoney={showFinancials} />
        </Card>

        {showFinancials && (
          <Card data-mve="A4">
            <CardTitle>Vendas por colaborador</CardTitle>
            {sales.bySeller.length === 0 ? (
              <p className="text-sm text-text-secondary">Nenhuma venda neste período ainda.</p>
            ) : (
              <ul className="space-y-3 text-sm">
                {sales.bySeller.map((seller) => (
                  <li key={seller.sellerId}>
                    <div className="mb-1 flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-foreground">{seller.name}</span>
                      <span className="shrink-0 tabular-nums text-text-secondary">
                        {plural(seller.count, "venda", "vendas")} ·{" "}
                        <span className="font-semibold text-foreground">{formatBRL(seller.total)}</span>
                      </span>
                    </div>
                    <ShareBar value={seller.total} max={topSellerTotal} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <Card data-mve="A5">
          <CardTitle>Produtos mais vendidos</CardTitle>
          {sales.topProducts.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda neste período ainda.</p>
          ) : (
            <ol className="space-y-2 text-sm">
              {sales.topProducts.map((product, index) => (
                <li key={product.name} className="flex items-baseline gap-3">
                  <span className="w-4 shrink-0 text-right tabular-nums text-text-secondary">{index + 1}</span>
                  <span className="min-w-0 flex-1 text-foreground">{product.name}</span>
                  <span className="shrink-0 tabular-nums text-text-secondary">{product.quantity} un.</span>
                </li>
              ))}
            </ol>
          )}
          {showFinancials && (
            <Link href="/relatorios/produtos" className="mt-4 inline-block text-sm text-text-secondary underline">
              Ver faturamento e margem por produto
            </Link>
          )}
        </Card>
      </div>
    </div>
  );
}
