import Link from "next/link";
import { headers } from "next/headers";
import { requireUser } from "@/lib/session";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { formatBRL, formatDate } from "@/lib/format";
import { StatCard } from "@/components/admin/stat-card";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { CopyField } from "@/components/ui/copy-field";
import { getDisplaysOverview, getFinancialAlerts } from "@/modules/displays/display-service";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { prisma } from "@/lib/prisma";
import { NoDisplayPermission } from "./no-permission";
import {
  DISPLAY_STATUS_BADGE,
  DISPLAY_STATUS_LABELS,
  RESELLER_STATUS_LABELS,
} from "./labels";

/** Dias sem acerto a partir dos quais o expositor merece uma visita. */
const VISIT_ALERT_DAYS = 15;

export default async function ExpositoresPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const [{ displays, totals, resellerCounts }, openRequests, financialAlerts, newClosings] = await Promise.all([
    getDisplaysOverview(user.tenantId),
    prisma.restockRequest.count({ where: { tenantId: user.tenantId, status: { in: ["OPEN", "PARTIAL"] } } }),
    getFinancialAlerts(user.tenantId),
    listStoreCashClosings(user.tenantId, { onlyPending: true, take: 200 }),
  ]);

  // Mesmo link do card "Portal do Representante" na página de cada expositor.
  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const portalLoginUrl = `${proto}://${host}/representante/entrar`;
  return (
    <div>
      <PageHeader
        title="Expositores"
        description="Mercadoria em consignação nos pontos parceiros: carga, visita, acerto e recebimento."
        actions={
          <>
            <Link
              href="/expositores/mapa"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Mapa
            </Link>
            {user.role === "ADMIN" && (
              <Link
                href="/expositores/indicadores"
                className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
              >
                Indicadores
              </Link>
            )}
            <Link
              href="/expositores/pedidos"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Pedidos de reposição
            </Link>
            <Link
              href="/expositores/fechamentos"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Fechamentos de caixa{newClosings.length > 0 ? ` (${newClosings.length})` : ""}
            </Link>
            <Link
              href="/expositores/tabela-precos"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Tabela de preços
            </Link>
            <Link
              href="/expositores/revendedores"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Revendedores
            </Link>
            <Link
              href="/expositores/novo"
              className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-brand-contrast hover:bg-brand-hover"
            >
              Novo expositor
            </Link>
          </>
        }
      />

      {newClosings.length > 0 && (
        <Link
          href="/expositores/fechamentos"
          className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 p-4 hover:bg-warning/15"
        >
          <span className="text-sm text-foreground">
            <strong>
              {newClosings.length === 1
                ? "1 fechamento de caixa novo"
                : `${newClosings.length} fechamentos de caixa novos`}
            </strong>{" "}
            para conferir ({[...new Set(newClosings.map((c) => c.resellerName))].join(", ")}) ·{" "}
            {formatBRL(newClosings.reduce((acc, c) => acc + c.total, 0))} vendidos, dos quais{" "}
            {formatBRL(newClosings.reduce((acc, c) => acc + c.debitTotal + c.creditTotal, 0))} no cartão
          </span>
          <span className="text-sm font-medium text-brand">Conferir →</span>
        </Link>
      )}

      {financialAlerts.length > 0 && (
        <div className="mb-6 rounded-lg border border-danger/30 bg-danger/5 p-4">
          <p className="mb-2 text-sm font-semibold text-foreground">Alertas financeiros</p>
          <ul className="space-y-1 text-sm">
            {financialAlerts.map((a) => (
              <li key={a.id}>
                <Link href={`/expositores/revendedores/${a.id}`} className="font-medium text-brand hover:underline">
                  {a.name}
                </Link>
                <span className="text-text-secondary">
                  {a.overdue ? ` · acerto vencido ${formatBRL(a.overdueAmount)}` : ""}
                  {a.overLimit
                    ? ` · limite excedido (${formatBRL(a.exposure)} de ${formatBRL(a.creditLimit ?? 0)})`
                    : a.nearLimit
                      ? ` · perto do limite (${formatBRL(a.exposure)} de ${formatBRL(a.creditLimit ?? 0)})`
                      : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Mercadoria nos expositores"
          value={formatBRL(totals.retailValue)}
          hint={
            canViewProductCost(user.role)
              ? `${totals.units} un. · custo ${formatBRL(totals.costValue)}`
              : `${totals.units} un.`
          }
        />
        <StatCard
          label="A receber dos revendedores"
          value={formatBRL(totals.pendingAmount)}
          hint={`${totals.pendingCount} acerto(s) pendente(s)${totals.unsettledPdvSales > 0 ? ` · + ${formatBRL(totals.unsettledPdvTransfer)} de repasse em ${totals.unsettledPdvSales} venda(s) do portal ainda sem acerto` : ""}`}
          tone={totals.pendingAmount > 0 ? "negative" : "default"}
        />
        <StatCard
          label="Vendido no mês (bruto)"
          value={formatBRL(totals.monthGross)}
          hint={`${totals.monthItems} un. vendidas nos pontos`}
        />
        <StatCard
          label="Líquido do mês para a loja"
          value={formatBRL(totals.monthNet)}
          hint="Já descontada a comissão dos revendedores"
          tone="positive"
        />
      </div>

      <div className="mb-6 rounded-xl border border-border bg-surface p-4">
        <p className="mb-1 text-sm font-semibold text-foreground">Portal do Representante</p>
        <p className="mb-3 text-xs text-text-muted">
          Envie este link para o representante entrar no portal. O usuário e a senha de cada um são
          criados na página do expositor (botão &quot;Abrir&quot;).
        </p>
        <CopyField label="Link de acesso" value={portalLoginUrl} />
      </div>

      {openRequests > 0 && (
        <Link
          href="/expositores/pedidos"
          className="mb-4 flex items-center justify-between rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground hover:bg-warning/20"
        >
          <span>
            <strong>{openRequests}</strong> pedido(s) de reposição dos representantes aguardando
          </span>
          <span className="font-medium text-warning">Ver pedidos →</span>
        </Link>
      )}

      <div className="mb-6 flex flex-wrap gap-2 text-sm">
        {(Object.keys(RESELLER_STATUS_LABELS) as (keyof typeof RESELLER_STATUS_LABELS)[]).map(
          (status) => (
            <Link
              key={status}
              href={`/expositores/revendedores?status=${status}`}
              className="rounded-full border border-border bg-surface px-3 py-1 text-text-secondary hover:bg-surface-hover"
            >
              {RESELLER_STATUS_LABELS[status]}:{" "}
              <span className="font-semibold text-foreground">{resellerCounts[status] ?? 0}</span>
            </Link>
          )
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Código</th>
              <th className="px-4 py-3 font-medium">Ponto / revendedor</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Unidades</th>
              <th className="px-4 py-3 text-right font-medium">Valor exposto</th>
              <th className="px-4 py-3 font-medium">Último acerto</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {displays.map((d) => {
              const days = d.daysSinceSettlement;
              const needsVisit =
                d.status === "INSTALLED" && d.units > 0 && (days === null || days >= VISIT_ALERT_DAYS);
              return (
                <tr key={d.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 font-medium text-foreground">
                    {d.code}
                    {d.name && <span className="block text-xs text-text-muted">{d.name}</span>}
                  </td>
                  <td className="px-4 py-3 text-text-secondary">
                    {d.reseller ? (
                      <Link href={`/expositores/revendedores/${d.reseller.id}`} className="hover:underline">
                        {d.reseller.name}
                      </Link>
                    ) : (
                      "—"
                    )}
                    {d.location && <span className="block text-xs text-text-muted">{d.location}</span>}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={DISPLAY_STATUS_BADGE[d.status]}>{DISPLAY_STATUS_LABELS[d.status]}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right text-text-secondary">{d.units}</td>
                  <td className="px-4 py-3 text-right text-foreground">{formatBRL(d.retailValue)}</td>
                  <td className="px-4 py-3 text-text-secondary">
                    {d.lastSettlementAt ? formatDate(d.lastSettlementAt) : "Nunca"}
                    {needsVisit && (
                      <Badge variant="warning" className="ml-2">
                        Visitar
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={`/expositores/${d.id}`} className="text-sm font-medium text-brand hover:underline">
                      Abrir
                    </Link>
                  </td>
                </tr>
              );
            })}
            {displays.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-text-muted">
                  Nenhum expositor cadastrado ainda. Cadastre o primeiro em “Novo expositor”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
