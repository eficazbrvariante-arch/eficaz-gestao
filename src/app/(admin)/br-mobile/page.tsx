import Link from "next/link";
import {
  Backpack, Bell, ChartColumn, ChevronRight, HandCoins, PackagePlus, Plus, Receipt, ShieldCheck, Tag, TriangleAlert, Trophy, Truck, UserCheck, Users,
  Wallet, Zap, type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { canEditBrMobile, canManageBrMobile, canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { prisma } from "@/lib/prisma";
import { getCashBoxBalance } from "@/modules/displays/display-cash-service";
import { getMobileActivity, getMobileTrend, getOpenBalances } from "@/modules/br-mobile/mobile-sales-service";
import { listCatalogCategories, listMobileResellers } from "@/modules/br-mobile/mobile-service";
import { AlertsPanel, type DashboardAlert } from "../dashboard/alerts-panel";
import { RankBadge, SectionTitle, StatTile } from "../dashboard/dashboard-ui";
import { TrendChart } from "./trend-chart";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "../expositores/labels";
import { NoBrMobilePermission, PersonPhoto } from "./ui";

type Row = Awaited<ReturnType<typeof listMobileResellers>>[number];
const sum = (rows: Row[], key: "backpack" | "transit", field: "units" | "value") => rows.reduce((acc, r) => acc + r[key][field], 0);

export default async function BrMobilePage() {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return <NoBrMobilePermission />;
  const canEdit = canEditBrMobile(user.role);
  const seesMoney = canManageBrMobileMoney(user.role);
  const [trend, cashBox, rows, categories, activity] = await Promise.all([
    getMobileTrend(user.tenantId),
    seesMoney ? getCashBoxBalance(prisma, user.tenantId, "MOBILE") : 0,
    listMobileResellers(user.tenantId),
    listCatalogCategories(user.tenantId),
    getMobileActivity(user.tenantId),
  ]);
  const requests = activity.requestsFrom.length;
  const balances = seesMoney ? await getOpenBalances(user.tenantId, rows.map((r) => r.id)) : null;
  const dues = [...(balances?.values() ?? [])].map((b) => b.due);
  const toReceive = dues.reduce((acc, due) => acc + Math.max(0, due), 0);
  const toPay = dues.reduce((acc, due) => acc + Math.max(0, -due), 0);
  const active = rows.filter((r) => r.status === "ACTIVE").length;
  const catalogSize = categories.filter((c) => c.mobileCatalog).length;
  const waiting = rows.reduce((acc, r) => acc + r.waiting, 0);
  const nameOf = new Map(rows.map((r) => [r.id, r.name]));

  const alerts: DashboardAlert[] = [];
  for (const r of rows.filter((r) => r.problems > 0)) {
    alerts.push({ key: `problema-${r.id}`, tone: "danger", title: `Envio com problema: ${r.name}`, detail: "Veio diferente. Decida o que faltou.", href: `/br-mobile/${r.id}` });
  }
  for (const id of new Set(activity.requestsFrom)) {
    alerts.push({ key: `pedido-${id}`, tone: "warning", title: `Pedido de reposição: ${nameOf.get(id) ?? "motoboy"}`, href: `/br-mobile/${id}` });
  }
  if (waiting > 0) {
    alerts.push({ key: "esperando", tone: "warning", title: waiting === 1 ? "1 envio esperando ele confirmar" : `${waiting} envios esperando eles confirmarem` });
  }
  if (seesMoney && activity.unchecked.sales > 0) {
    alerts.push({
      key: "maquininha", tone: "warning", title: `Conferir na maquininha: ${activity.unchecked.sales} venda(s)`,
      detail: `${formatBRL(activity.unchecked.total)} em Pix e cartão. Confira no acerto de cada um.`,
    });
  }
  if (seesMoney && activity.openDisputes > 0) {
    alerts.push({ key: "estornos", tone: "warning", title: `Estornos ou contestações sem decisão: ${activity.openDisputes}` });
  }

  const shortcuts: { label: string; href: string; icon: LucideIcon; primary?: boolean }[] = [
    ...(canEdit ? [{ label: "Novo motoboy", href: "/br-mobile/novo", icon: Plus, primary: true }] : []),
    ...(seesMoney
      ? [
          { label: "Caixa dos Motoboys", href: "/br-mobile/caixa", icon: Wallet },
          { label: "Resultados", href: "/br-mobile/resultados", icon: ChartColumn },
          { label: "Patrimônio", href: "/br-mobile/patrimonio", icon: ShieldCheck },
        ]
      : []),
    ...(canEdit ? [{ label: "Catálogo", href: "/br-mobile/catalogo", icon: Tag }] : []),
  ];

  return (
    <div className="space-y-4">
      <div data-mve="M1">
        <PageHeader
          title="Motoboys"
          description="A loja que vai até você."
          actions={
            canEdit && (
              <Link
                href="/br-mobile/novo"
                className="hidden min-h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover md:flex"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                Novo motoboy
              </Link>
            )
          }
        />
      </div>

      {catalogSize === 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
          <span>
            Você já pode enviar qualquer produto. Falta escolher o que os motoboys podem pedir na Reposição.{" "}
            {canEdit ? (
              <Link href="/br-mobile/catalogo" className="font-semibold underline">
                Escolher as categorias
              </Link>
            ) : (
              "Peça ao Administrador para escolher."
            )}
          </span>
        </p>
      )}

      <section data-mve="M2" aria-label="Indicadores" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Vendas hoje" value={seesMoney ? formatBRL(activity.today.total) : activity.today.sales} tone="green" icon={Receipt}>
          <p className="mt-1 text-xs text-text-secondary">{activity.today.sales === 1 ? "1 venda" : `${activity.today.sales} vendas`}</p>
        </StatTile>
        <StatTile label="Vendas no mês" value={seesMoney ? formatBRL(activity.month.total) : activity.month.sales} tone="blue" icon={ChartColumn}>
          <p className="mt-1 text-xs text-text-secondary">{activity.month.sales === 1 ? "1 venda" : `${activity.month.sales} vendas`}</p>
        </StatTile>
        <StatTile label="Motoboys ativos" value={active} tone="teal" icon={UserCheck}>
          <p className="mt-1 text-xs text-text-secondary">
            {rows.length} no total · {rows.length - active} fora de atividade
          </p>
        </StatTile>
        <StatTile label="Pedidos de reposição" value={requests} tone={requests > 0 ? "amber" : "teal"} icon={PackagePlus}>
          <p className="mt-1 text-xs text-text-secondary">{requests > 0 ? "Aguardando você" : "Nenhum em aberto"}</p>
        </StatTile>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card data-mve="M5">
          <SectionTitle icon={Bell}>Avisos e pendências{alerts.length > 0 && ` (${alerts.length})`}</SectionTitle>
          <AlertsPanel alerts={alerts} />
        </Card>

        {shortcuts.length > 0 && (
          <Card data-mve="M3">
            <SectionTitle icon={Zap}>Acessos rápidos</SectionTitle>
            <nav aria-label="Acessos rápidos dos motoboys" className="grid grid-cols-2 gap-2">
              {shortcuts.map((s) => (
                <Link
                  key={s.href}
                  href={s.href}
                  className={clsx(
                    "flex min-h-14 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold",
                    s.primary
                      ? "border-brand bg-brand text-brand-contrast hover:bg-brand-hover"
                      : "border-border bg-surface-elevated text-foreground hover:border-border-active hover:bg-surface-hover"
                  )}
                >
                  <s.icon aria-hidden="true" className="h-5 w-5 shrink-0" />
                  {s.label}
                </Link>
              ))}
            </nav>
          </Card>
        )}

        {balances && (
          <Card data-mve="M6">
            <SectionTitle icon={HandCoins}>Financeiro</SectionTitle>
            <dl className="space-y-2 text-sm">
              {(
                [
                  ["Eles entregam à loja", toReceive],
                  ["A loja paga a eles", toPay],
                  ["Dinheiro no Caixa dos Motoboys", cashBox],
                  ["Pix e cartão a conferir", activity.unchecked.total],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 rounded-lg bg-surface-elevated px-3 py-2">
                  <dt className="text-foreground">{label}</dt>
                  <dd className="shrink-0 text-base font-bold tabular-nums text-foreground">{formatBRL(value)}</dd>
                </div>
              ))}
            </dl>
          </Card>
        )}

        <Card data-mve="M4">
          <SectionTitle icon={Trophy}>Quem mais vendeu no mês</SectionTitle>
          {activity.ranking.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma venda neste mês ainda.</p>
          ) : (
            <ol className="space-y-3 text-sm">
              {activity.ranking.map((r, index) => (
                <li key={r.resellerId} className="flex items-center gap-3">
                  <RankBadge position={index + 1} />
                  <Link href={`/br-mobile/${r.resellerId}`} className="min-w-0 flex-1 truncate text-foreground hover:underline">
                    {nameOf.get(r.resellerId)}
                  </Link>
                  <span className="shrink-0 font-semibold tabular-nums text-foreground">
                    {seesMoney ? formatBRL(r.total) : r.sales === 1 ? "1 venda" : `${r.sales} vendas`}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card data-mve="M8" className="xl:col-span-2">
          <SectionTitle icon={ChartColumn}>Vendas nos últimos 7 dias</SectionTitle>
          <TrendChart days={trend} showMoney={seesMoney} />
        </Card>
      </div>

      <Card data-mve="M7">
        <SectionTitle icon={Users}>Motoboys e mochilas</SectionTitle>
        <div className="mb-4 grid grid-cols-2 gap-3">
          <StatTile label="Nas mochilas" value={formatBRL(sum(rows, "backpack", "value"))} tone="blue" icon={Backpack}>
            <p className="mt-1 text-xs text-text-secondary">{sum(rows, "backpack", "units")} un. · preço de venda</p>
          </StatTile>
          <StatTile label="A caminho" value={formatBRL(sum(rows, "transit", "value"))} tone="amber" icon={Truck}>
            <p className="mt-1 text-xs text-text-secondary">{sum(rows, "transit", "units")} un. sem confirmação</p>
          </StatTile>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-text-secondary">Nenhum motoboy cadastrado ainda.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/br-mobile/${r.id}`}
                  className={clsx(
                    "flex min-h-20 items-center gap-3 rounded-xl border bg-surface-elevated p-3 hover:bg-surface-hover",
                    r.problems > 0 ? "border-danger/60" : "border-border hover:border-border-active"
                  )}
                >
                  <PersonPhoto url={r.photoUrl} name={r.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-foreground">{r.name}</span>
                    <span className="block truncate text-sm text-text-secondary">
                      {r.mobileCode} · {r.addressCity}
                    </span>
                    <span className="block text-sm text-foreground">
                      Mochila: {r.backpack.units} un. · {formatBRL(r.backpack.value)}
                    </span>
                    <DueText due={balances?.get(r.id)?.due ?? 0} />
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.status !== "ACTIVE" && <Badge variant={RESELLER_STATUS_BADGE[r.status]}>{RESELLER_STATUS_LABELS[r.status]}</Badge>}
                      {!r.portalEnabled && <Badge variant="warning">Sem acesso liberado</Badge>}
                      {activity.requestsFrom.includes(r.id) && <Badge variant="warning">Pediu reposição</Badge>}
                      {r.waiting > 0 && <Badge variant="warning">{r.waiting} a confirmar</Badge>}
                      {r.problems > 0 && <Badge variant="danger">{r.problems} com problema</Badge>}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-text-secondary" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DueText({ due }: { due: number }) {
  if (due === 0) return null;
  return (
    <span className="block text-sm font-semibold text-foreground">
      {due > 0 ? "Entrega à loja" : "A loja paga"}: {formatBRL(Math.abs(due))}
    </span>
  );
}
