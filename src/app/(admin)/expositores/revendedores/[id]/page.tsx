import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  getResellerFinancialPosition,
  listPricedProducts,
  listSettlementPayments,
} from "@/modules/displays/display-service";
import { ResellerFinanceForm } from "../../finance-form";
import { listRestockRequests } from "@/modules/reseller-portal/portal-service";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { previewCashClosing } from "@/modules/reseller-portal/pdv-service";
import { CashClosingList } from "../../cash-closing-list";
import { PortalAccessForm } from "../../portal-access-form";
import { RestockRequestList } from "../../restock-request-list";
import { NoDisplayPermission } from "../../no-permission";
import { PriceTableEditor } from "../../price-table-editor";
import { PortalPinForm } from "../../portal-pin-form";
import { ResellerForm } from "../../reseller-form";
import { LocationPicker } from "../../location-picker";
import { DISPLAY_STATUS_BADGE, DISPLAY_STATUS_LABELS, PAYMENT_LABELS } from "../../labels";

export default async function RevendedorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const reseller = await prisma.reseller.findFirst({
    where: { id, tenantId: user.tenantId },
    include: {
      displays: { orderBy: { code: "asc" } },
      settlements: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { display: { select: { code: true } } },
      },
      // Só a contagem: os dados dos clientes ficam com o representante.
      _count: { select: { customers: true } },
    },
  });
  if (!reseller) notFound();
  const customerCount = reseller._count.customers;

  const showCost = canViewProductCost(user.role);
  const products = await listPricedProducts(user.tenantId, { resellerId: reseller.id });
  const customPrices = products.filter((p) => p.resellerPrice !== null || p.resellerTransfer !== null).length;
  const requests = await listRestockRequests(user.tenantId, { resellerId: reseller.id });
  const [finance, payments, closings, openCash] = await Promise.all([
    getResellerFinancialPosition(user.tenantId, reseller.id),
    listSettlementPayments(user.tenantId, reseller.id, 30),
    listStoreCashClosings(user.tenantId, { resellerId: reseller.id, take: 5 }),
    previewCashClosing(user.tenantId, reseller.id),
  ]);

  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const loginUrl = `${proto}://${host}/representante/entrar`;

  const totalNet = reseller.settlements.reduce((acc, s) => acc + Number(s.netAmount), 0);
  const pending = reseller.settlements
    .filter((s) => !s.paidAt)
    .reduce((acc, s) => acc + Number(s.netAmount) - Number(s.paidAmount), 0);

  return (
    <div>
      <PageHeader
        title={reseller.name}
        description={`Últimos acertos: ${formatBRL(totalNet)} líquido · ${formatBRL(pending)} a receber · ${customerCount} ${customerCount === 1 ? "cliente cadastrado" : "clientes cadastrados"} no portal`}
        actions={
          <Link
            href="/expositores/revendedores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardTitle>Cadastro</CardTitle>
          <ResellerForm
            resellerId={reseller.id}
            defaultValues={{
              name: reseller.name,
              document: reseller.document ?? "",
              contactName: reseller.contactName ?? "",
              phone: reseller.phone ?? "",
              email: reseller.email ?? "",
              addressStreet: reseller.addressStreet ?? "",
              addressNumber: reseller.addressNumber ?? "",
              addressCity: reseller.addressCity ?? "",
              addressState: reseller.addressState ?? "",
              status: reseller.status,
              notes: reseller.notes ?? "",
            }}
          />
        </Card>

        <Card className="xl:col-span-2">
          <CardTitle>Localização no mapa da rede</CardTitle>
          <LocationPicker
            resellerId={reseller.id}
            latitude={reseller.latitude}
            longitude={reseller.longitude}
            hasAddress={!!reseller.addressStreet && !!reseller.addressCity}
          />
        </Card>

        <Card className="xl:col-span-2">
          <CardTitle>Financeiro</CardTitle>
          {(finance.overdue || finance.overLimit) && (
            <p className="mb-3 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
              {finance.overdue && `Acerto vencido: ${formatBRL(finance.overdueAmount)} (${finance.overdueCount}). `}
              {finance.overLimit && `Limite excedido: ${formatBRL(finance.exposure)} de ${formatBRL(finance.creditLimit ?? 0)}. `}
              {finance.restockBlockedReason ? "Reposição bloqueada." : ""}
            </p>
          )}
          {!finance.overLimit && finance.nearLimit && (
            <p className="mb-3 rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
              Perto do limite: {formatBRL(finance.exposure)} de {formatBRL(finance.creditLimit ?? 0)}.
            </p>
          )}
          <div className="mb-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
            {[
              { label: "Mercadoria consignada (repasse)", value: finance.consigned },
              { label: "Repasse em aberto (vendas sem acerto)", value: finance.openTransfer },
              { label: "Acertos pendentes", value: finance.pendingSettlements },
              { label: "Total com o revendedor", value: finance.exposure },
            ].map((k) => (
              <div key={k.label} className="rounded-md border border-border p-3">
                <p className="text-xs text-text-muted">{k.label}</p>
                <p className="text-lg font-semibold text-foreground">{formatBRL(k.value)}</p>
              </div>
            ))}
          </div>
          <p className="mb-4 text-xs text-text-muted">
            Limite: {finance.creditLimit === null ? "sem limite" : `${formatBRL(finance.creditLimit)} · disponível ${formatBRL(finance.available ?? 0)}`}
            {finance.nextDue ? ` · próximo vencimento ${formatDate(finance.nextDue)}` : ""}. Cada valor entra uma vez só: a
            venda sai da mercadoria consignada na hora e o repasse em aberto vira acerto quando a loja acerta.
          </p>
          <ResellerFinanceForm
            resellerId={reseller.id}
            canEdit={user.role === "ADMIN"}
            defaults={{
              creditLimit: reseller.creditLimit !== null ? Number(reseller.creditLimit) : null,
              paymentTermDays: reseller.paymentTermDays,
              blockRestockWhenOverdue: reseller.blockRestockWhenOverdue,
              blockRestockWhenOverLimit: reseller.blockRestockWhenOverLimit,
            }}
          />
          <p className="mb-2 mt-5 text-sm font-medium text-foreground">Histórico de pagamentos</p>
          {payments.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhum pagamento ainda.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {payments.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="text-text-secondary">
                    {formatDateTime(p.paidAt)} · {p.displayCode} (acerto de {formatDate(p.settlementDate)},{" "}
                    {formatBRL(p.settlementAmount)}){p.userName ? ` · ${p.userName}` : ""}
                  </span>
                  <span className="font-medium text-foreground">
                    {formatBRL(p.amount)} · {PAYMENT_LABELS[p.paymentMethod] ?? p.paymentMethod}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            <CardTitle>Portal do Representante</CardTitle>
            <PortalAccessForm
              resellerId={reseller.id}
              resellerName={reseller.name}
              phone={reseller.phone}
              loginUrl={loginUrl}
              current={{
                username: reseller.portalUsername,
                enabled: reseller.portalEnabled,
                hasPassword: !!reseller.portalPasswordHash,
                lastLoginAt: reseller.portalLastLoginAt ? formatDateTime(reseller.portalLastLoginAt) : null,
              }}
            />
          </Card>

          <Card>
            <CardTitle>PIN do administrativo do portal</CardTitle>
            <PortalPinForm resellerId={reseller.id} hasPin={!!reseller.portalPinHash} />
          </Card>

          <Card>
            <CardTitle>Pedidos de reposição</CardTitle>
            <RestockRequestList requests={requests.slice(0, 10)} showReseller={false} />
          </Card>

          <Card>
            <CardTitle>Expositores neste ponto</CardTitle>
            {reseller.displays.length === 0 ? (
              <p className="text-sm text-text-muted">
                Nenhum ainda.{" "}
                <Link href="/expositores/novo" className="text-brand hover:underline">
                  Cadastrar expositor
                </Link>
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {reseller.displays.map((d) => (
                  <li key={d.id} className="flex items-center justify-between">
                    <Link href={`/expositores/${d.id}`} className="font-medium text-brand hover:underline">
                      {d.code}
                    </Link>
                    <Badge variant={DISPLAY_STATUS_BADGE[d.status]}>{DISPLAY_STATUS_LABELS[d.status]}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardTitle>Acertos</CardTitle>
            {reseller.settlements.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhum acerto ainda.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {reseller.settlements.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2">
                    <span className="text-text-secondary">
                      {formatDate(s.createdAt)} · {s.display.code}
                    </span>
                    <span className="text-right">
                      <span className="font-medium text-foreground">{formatBRL(Number(s.netAmount))}</span>{" "}
                      {s.paidAt ? (
                        <Badge variant="success">{PAYMENT_LABELS[s.paymentMethod ?? ""] ?? "Ok"}</Badge>
                      ) : (
                        <Badge variant="warning">A receber</Badge>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Card className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Fechamentos de caixa no portal</CardTitle>
          <Link
            href={`/expositores/fechamentos?ver=todos&revendedor=${reseller.id}`}
            className="text-sm font-medium text-brand hover:underline"
          >
            Ver todos
          </Link>
        </div>
        <div className="mb-4 rounded-md border border-border p-3 text-sm">
          <p className="mb-1 font-medium text-foreground">Caixa aberto agora (ainda não fechado)</p>
          {openCash.salesCount === 0 ? (
            <p className="text-text-muted">Nenhuma venda desde o último fechamento.</p>
          ) : (
            <p className="text-text-secondary">
              {openCash.salesCount} {openCash.salesCount === 1 ? "venda" : "vendas"} ·{" "}
              <strong className="text-foreground">{formatBRL(openCash.total)}</strong>
              {openCash.periodStart ? ` desde ${formatDateTime(openCash.periodStart)}` : ""} · Pix{" "}
              {formatBRL(openCash.pixTotal)} · Dinheiro {formatBRL(openCash.cashTotal)} · Débito{" "}
              {formatBRL(openCash.debitTotal)} · Crédito {formatBRL(openCash.creditTotal)}
            </p>
          )}
        </div>
        <CashClosingList closings={closings} showReseller={false} />
      </Card>

      <Card className="mt-6">
        <CardTitle>Preço de venda e repasse para {reseller.name} · {customPrices} produto(s) com valor próprio</CardTitle>
        <p className="mb-3 text-sm text-text-muted">
          Preço de venda ao consumidor e repasse à loja combinados com este revendedor — valem no lugar do padrão nas
          cargas dos expositores deste ponto. Em branco, segue o padrão. O ganho do revendedor é a diferença entre os
          dois.
        </p>
        <PriceTableEditor
          resellerId={reseller.id}
          resellerName={reseller.name}
          rows={products.map((p) => ({ ...p, costPrice: showCost ? p.costPrice : null }))}
        />
      </Card>
    </div>
  );
}
