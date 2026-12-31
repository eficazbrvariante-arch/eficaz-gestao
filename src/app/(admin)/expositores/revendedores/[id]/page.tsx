import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { Clock, Globe, HandCoins, History, KeyRound, MapPin, Package, RefreshCw, ShoppingCart, Store, Tag, User, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  getResellerFinancialPosition,
  listPricedProducts,
  listSettlementPayments,
} from "@/modules/displays/display-service";
import { EditPanel } from "../../edit-panel";
import { BackLink, CollapsibleList, SectionHeader, SummaryList } from "../../section-ui";
import { SectionTitle, StatTile } from "../../../dashboard/dashboard-ui";
import { ResellerFinanceForm } from "../../finance-form";
import { listRestockRequests } from "@/modules/reseller-portal/portal-service";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { previewCashClosing } from "@/modules/reseller-portal/pdv-service";
import { CashClosingList } from "../../cash-closing-list";
import { PortalAccessForm } from "../../portal-access-form";
import { RestockRequestList } from "../../restock-request-list";
import { listDisputes } from "@/modules/finance/sale-dispute";
import { DisputePanel } from "../../dispute-panel";
import { NoDisplayPermission } from "../../no-permission";
import { PriceTableEditor } from "../../price-table-editor";
import { PortalPinForm } from "../../portal-pin-form";
import { ResellerForm } from "../../reseller-form";
import { LocationPicker } from "../../location-picker";
import {
  DISPLAY_STATUS_BADGE,
  DISPLAY_STATUS_LABELS,
  paidWithLabel,
  RESELLER_STATUS_BADGE,
  RESELLER_STATUS_LABELS,
} from "../../labels";

export default async function RevendedorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const reseller = await prisma.reseller.findFirst({
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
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
  const isAdmin = user.role === "ADMIN";
  const [disputes, finance, payments, closings, openCash] = await Promise.all([
    isAdmin ? listDisputes(user.tenantId, reseller.id) : [],
    getResellerFinancialPosition(user.tenantId, reseller.id),
    listSettlementPayments(user.tenantId, reseller.id, 30),
    listStoreCashClosings(user.tenantId, { resellerId: reseller.id, take: 5 }),
    previewCashClosing(user.tenantId, reseller.id),
  ]);

  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const loginUrl = `${proto}://${host}/representante/entrar`;

  const address = [
    [reseller.addressStreet, reseller.addressNumber].filter(Boolean).join(", "),
    [reseller.addressCity, reseller.addressState].filter(Boolean).join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
  const located = reseller.latitude !== null && reseller.longitude !== null;
  const portalStatus = !reseller.portalPasswordHash
    ? { label: "Sem acesso criado", variant: "neutral" as const }
    : reseller.portalEnabled
      ? { label: "Acesso liberado", variant: "success" as const }
      : { label: "Acesso bloqueado", variant: "warning" as const };

  return (
    <div data-mve="R9" className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {reseller.name}
            <Badge variant={RESELLER_STATUS_BADGE[reseller.status]}>{RESELLER_STATUS_LABELS[reseller.status]}</Badge>
          </span>
        }
        description={`${customerCount} ${customerCount === 1 ? "cliente cadastrado" : "clientes cadastrados"} por ele no portal`}
        actions={<BackLink href="/expositores/revendedores" />}
      />

      {(finance.overdue || finance.overLimit) && (
        <p className="rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {finance.overdue && `Acerto vencido: ${formatBRL(finance.overdueAmount)} (${finance.overdueCount}). `}
          {finance.overLimit && `Limite excedido: ${formatBRL(finance.exposure)} de ${formatBRL(finance.creditLimit ?? 0)}. `}
          {finance.restockBlockedReason ? "Reposição bloqueada." : ""}
        </p>
      )}
      {!finance.overLimit && finance.nearLimit && (
        <p className="rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm font-medium text-warning">
          Perto do limite: {formatBRL(finance.exposure)} de {formatBRL(finance.creditLimit ?? 0)}.
        </p>
      )}

      <section aria-label="Resumo financeiro">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatTile label="Total com o revendedor" value={formatBRL(finance.exposure)} tone="green" icon={Wallet}>
            <p className="mt-1 text-xs text-text-secondary">Mercadoria {formatBRL(finance.consigned)} + deve {formatBRL(finance.owed)}</p>
          </StatTile>
          <StatTile label="Mercadoria com ele (repasse)" value={formatBRL(finance.consigned)} tone="blue" icon={Package}>
            <p className="mt-1 text-xs text-text-secondary">Ainda não vendida</p>
          </StatTile>
          <StatTile label="Vendas sem acerto (repasse)" value={formatBRL(finance.openTransfer)} tone="violet" icon={Clock}>
            <p className="mt-1 text-xs text-text-secondary">
              {finance.alreadyWithStore > 0
                ? `Já com a Eficaz BR: ${formatBRL(finance.alreadyWithStore)}`
                : "Vira acerto na próxima visita"}
            </p>
          </StatTile>
          <StatTile label="Acertos a receber" value={formatBRL(finance.pendingSettlements)} tone="amber" icon={History}>
            <p className="mt-1 text-xs text-text-secondary">
              {finance.overdue
                ? `Já venceu: ${formatBRL(finance.overdueAmount)}`
                : finance.nextDue
                  ? `Próximo vencimento ${formatDate(finance.nextDue)}`
                  : "Sem vencimento marcado"}
            </p>
          </StatTile>
        </div>
        <p className="mt-2 text-xs text-text-secondary">
          Cada valor entra uma vez só: a venda sai da mercadoria na hora, e o repasse vira acerto quando a loja acerta.
          O cartão que passou na máquina da Eficaz BR já está descontado do que ele deve.
        </p>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader
            icon={User}
            title="Responsável e contato"
            action={
              <EditPanel title={`Dados de ${reseller.name}`}>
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
              </EditPanel>
            }
          />
          <SummaryList
            items={[
              { label: "Responsável", value: reseller.contactName },
              { label: "WhatsApp / telefone", value: reseller.phone },
              { label: "CPF / CNPJ", value: reseller.document },
              { label: "E-mail", value: reseller.email },
              { label: "Endereço", value: address, full: true },
              { label: "Observações", value: reseller.notes, full: true },
            ]}
          />
        </Card>

        <Card>
          <SectionHeader
            icon={Wallet}
            title="Limite e prazo"
            action={
              user.role === "ADMIN" && (
                <EditPanel title={`Limite e prazo de ${reseller.name}`}>
                  <ResellerFinanceForm
                    resellerId={reseller.id}
                    canEdit
                    defaults={{
                      creditLimit: reseller.creditLimit !== null ? Number(reseller.creditLimit) : null,
                      paymentTermDays: reseller.paymentTermDays,
                      blockRestockWhenOverdue: reseller.blockRestockWhenOverdue,
                      blockRestockWhenOverLimit: reseller.blockRestockWhenOverLimit,
                    }}
                  />
                </EditPanel>
              )
            }
          />
          <SummaryList
            items={[
              {
                label: "Limite de crédito",
                value: finance.creditLimit === null ? "Sem limite" : formatBRL(finance.creditLimit),
              },
              {
                label: "Ainda disponível",
                value: finance.creditLimit === null ? "Sem limite" : formatBRL(finance.available ?? 0),
              },
              {
                label: "Prazo para pagar o acerto",
                value: `${reseller.paymentTermDays} ${reseller.paymentTermDays === 1 ? "dia" : "dias"}`,
              },
              {
                label: "Bloqueia reposição",
                value:
                  [
                    reseller.blockRestockWhenOverdue && "com acerto vencido",
                    reseller.blockRestockWhenOverLimit && "acima do limite",
                  ]
                    .filter(Boolean)
                    .join(" e ") || "Não bloqueia",
              },
            ]}
          />
          {user.role !== "ADMIN" && (
            <p className="mt-3 text-xs text-text-secondary">Só o Admin altera limite, prazo e bloqueios.</p>
          )}
        </Card>

        <Card>
          <SectionHeader
            icon={Globe}
            title="Portal do Representante"
            action={
              <EditPanel
                title="Portal do Representante"
                description="Usuário, senha e envio do acesso pelo WhatsApp."
                label={reseller.portalPasswordHash ? "Editar ou enviar acesso" : "Criar acesso"}
              >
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
              </EditPanel>
            }
          />
          <SummaryList
            items={[
              { label: "Situação", value: <Badge variant={portalStatus.variant}>{portalStatus.label}</Badge> },
              { label: "Usuário", value: reseller.portalUsername },
              {
                label: "Último acesso",
                value: reseller.portalLastLoginAt ? formatDateTime(reseller.portalLastLoginAt) : "Ainda não entrou",
                full: true,
              },
            ]}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-elevated px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <KeyRound aria-hidden="true" className="h-5 w-5 shrink-0 text-brand" />
              <span>
                <span className="block text-xs text-text-secondary">PIN da parte administrativa</span>
                <span className="font-semibold text-foreground">{reseller.portalPinHash ? "Criado" : "Sem PIN"}</span>
              </span>
            </div>
            <EditPanel title="PIN da parte administrativa" label={reseller.portalPinHash ? "Trocar PIN" : "Criar PIN"}>
              <PortalPinForm resellerId={reseller.id} hasPin={!!reseller.portalPinHash} />
            </EditPanel>
          </div>
        </Card>

        {isAdmin && (
          <DisputePanel
            resellerId={reseller.id}
            rows={disputes.map((d) => ({
            id: d.id, number: d.number, type: d.type, amount: d.amount, reason: d.reason, when: formatDateTime(d.createdAt),
            by: d.createdByName, resolution: d.resolution, resolvedBy: d.resolvedByName,
          }))}
          />
        )}

        <Card>
          <SectionTitle icon={Store}>Expositores neste ponto ({reseller.displays.length})</SectionTitle>
          {reseller.displays.length === 0 ? (
            <p className="text-sm text-text-secondary">
              Nenhum ainda.{" "}
              <Link href="/expositores/novo" className="font-semibold text-foreground underline">
                Cadastrar expositor
              </Link>
            </p>
          ) : (
            <ul className="space-y-2 text-sm">
              {reseller.displays.map((d) => (
                <li key={d.id}>
                  <Link
                    href={`/expositores/${d.id}`}
                    className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated px-3 font-bold text-foreground hover:border-border-active hover:bg-surface-hover"
                  >
                    {d.code}
                    <Badge variant={DISPLAY_STATUS_BADGE[d.status]}>{DISPLAY_STATUS_LABELS[d.status]}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-elevated px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <MapPin aria-hidden="true" className={located ? "h-5 w-5 shrink-0 text-brand" : "h-5 w-5 shrink-0 text-warning"} />
              <span>
                <span className="block text-xs text-text-secondary">Local no mapa da rede</span>
                <span className="font-semibold text-foreground">{located ? "Já está no mapa" : "Sem localização"}</span>
              </span>
            </div>
            <EditPanel
              title={`Local de ${reseller.name} no mapa`}
              label={located ? "Ajustar no mapa" : "Colocar no mapa"}
            >
              <LocationPicker
                resellerId={reseller.id}
                latitude={reseller.latitude}
                longitude={reseller.longitude}
                hasAddress={!!reseller.addressStreet && !!reseller.addressCity}
              />
            </EditPanel>
          </div>
        </Card>

        <Card>
          <SectionTitle icon={RefreshCw}>Pedidos de reposição</SectionTitle>
          <RestockRequestList requests={requests.slice(0, 10)} showReseller={false} />
        </Card>

        <Card>
          <SectionTitle icon={HandCoins}>Acertos e pagamentos</SectionTitle>
          <h3 className="mb-1 text-sm font-semibold text-foreground">Acertos</h3>
          {reseller.settlements.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum acerto ainda.</p>
          ) : (
            <CollapsibleList
              preview={5}
              items={reseller.settlements.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="text-text-secondary">
                    {formatDate(s.createdAt)} · {s.display.code}
                  </span>
                  <span className="text-right">
                    <span className="font-semibold tabular-nums text-foreground">{formatBRL(Number(s.netAmount))}</span>{" "}
                    {s.paidAt ? (
                      <Badge variant="success">{s.paymentMethod ? paidWithLabel(s.paymentMethod) : "Ok"}</Badge>
                    ) : (
                      <Badge variant="warning">A receber</Badge>
                    )}
                    {!s.paidAt && Number(s.paidAmount) > 0 && (
                      <span className="block text-xs text-text-secondary">
                        falta {formatBRL(Number(s.netAmount) - Number(s.paidAmount))}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            />
          )}
          <h3 className="mb-1 mt-5 text-sm font-semibold text-foreground">Histórico de pagamentos</h3>
          {payments.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum pagamento ainda.</p>
          ) : (
            <CollapsibleList
              preview={5}
              items={payments.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="text-text-secondary">
                    {formatDateTime(p.paidAt)} · {p.displayCode} (acerto de {formatDate(p.settlementDate)},{" "}
                    {formatBRL(p.settlementAmount)}){p.userName ? ` · ${p.userName}` : ""}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {p.amount < 0 && "Comissão paga: "}
                    {formatBRL(Math.abs(p.amount))} · {paidWithLabel(p.paymentMethod)}
                  </span>
                </li>
              ))}
            />
          )}
        </Card>
      </div>

      <Card>
        <SectionHeader
          icon={ShoppingCart}
          title="Fechamentos de caixa no portal"
          action={
            <Link
              href={`/expositores/fechamentos?ver=todos&revendedor=${reseller.id}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover"
            >
              Ver todos
            </Link>
          }
        />
        <div className="mb-4 rounded-xl border border-border bg-surface-elevated p-4 text-sm">
          <p className="mb-1 font-semibold text-foreground">Caixa aberto agora (ainda não fechado)</p>
          {openCash.salesCount === 0 ? (
            <p className="text-text-secondary">Nenhuma venda desde o último fechamento.</p>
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

      <Card>
        <SectionHeader
          icon={Tag}
          title="Preço de venda e repasse"
          action={
            <EditPanel
              wide
              label="Editar preços"
              title={`Preços de ${reseller.name}`}
              description="Em branco, vale o preço padrão. Cada linha tem o seu botão Salvar."
            >
              <PriceTableEditor
                resellerId={reseller.id}
                resellerName={reseller.name}
                rows={products.map((p) => ({ ...p, costPrice: showCost ? p.costPrice : null }))}
              />
            </EditPanel>
          }
        />
        <p className="text-sm text-text-secondary">
          <strong className="text-foreground">
            {customPrices} {customPrices === 1 ? "produto" : "produtos"} com valor próprio.
          </strong>{" "}
          Os outros seguem a tabela padrão. O ganho do revendedor é a diferença entre o preço de venda e o repasse.
        </p>
      </Card>
    </div>
  );
}
