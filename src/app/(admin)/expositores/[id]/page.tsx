import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  ArrowLeftRight,
  CalendarCheck,
  ClipboardCheck,
  Globe,
  History,
  Package,
  PiggyBank,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Store,
  TrendingUp,
  TriangleAlert,
  Truck,
  Wallet,
} from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import {
  getDisplayBalance,
  getDisplaySalesBetween,
  getDisplaySalesPeriods,
  getPendingPdvSales,
  getRestockSuggestions,
  listPricedProducts,
  resolveItemTransfers,
} from "@/modules/displays/display-service";
import { summarizeSalesPeriods } from "@/modules/displays/sales-periods";
import { parseCustomPeriod } from "@/lib/custom-period";
import { unitGain } from "@/modules/displays/transfer";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CopyField } from "@/components/ui/copy-field";
import { NoDisplayPermission } from "../no-permission";
import { DisplayForm } from "../display-form";
import { CostToggle, CostValue, CostVisibilityProvider } from "../cost-visibility";
import { InlineEdit } from "../edit-panel";
import { BackLink, CollapsibleList, SummaryList } from "../section-ui";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import {
  DISPLAY_STATUS_BADGE,
  DISPLAY_STATUS_LABELS,
  MOVEMENT_LABELS,
  PAYMENT_LABELS,
  paidWithLabel,
} from "../labels";
import { OCCURRENCE_LABELS } from "@/modules/displays/occurrences";
import {
  EditItemPriceButton,
  MinQuantityButton,
  ReceiveSettlementForm,
  RetireDisplayButton,
  ReturnItemButton,
  SettlementForm,
} from "./stock-forms";
import { getDisplayHistory } from "@/modules/displays/display-undo";
import { SalesPanel } from "./sales-panel";
import { UndoButton } from "./undo-button";
import { BalancePanel } from "./balance-panel";
import { hasDisplayCashAccess } from "@/modules/displays/display-cash-service";
import { PayCommissionForm } from "./pay-commission-form";
import { ReceiveForm } from "./receive-form";
import { LoadForm, type LoadPrefill } from "./load-form";

/** Dias inteiros desde a data (fora do render, para o componente continuar puro). */
function daysSince(date: Date) {
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
}

function daysAgoLabel(days: number) {
  if (days === 0) return "Hoje";
  return days === 1 ? "Há 1 dia" : `Há ${days} dias`;
}

/** Acerto vencido (fora do render, para o componente continuar puro). */
function isPastDue(date: Date) {
  return date.getTime() < Date.now();
}

export default async function ExpositorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pedido?: string; sugestao?: string; de?: string; ate?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const display = await prisma.display.findFirst({
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
    include: {
      reseller: true,
      items: {
        where: { quantity: { gt: 0 } },
        include: { product: { select: { name: true, costPrice: true } } },
        orderBy: { product: { name: "asc" } },
      },
      settlements: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { user: { select: { name: true } } },
      },
      movements: {
        orderBy: { createdAt: "desc" },
        take: 40,
        include: {
          product: { select: { name: true } },
          user: { select: { name: true } },
          resellerSale: { select: { number: true } },
        },
      },
      // Venda não registrada já aparece no acerto; aqui só perdas e devoluções.
      occurrences: {
        where: { type: { not: "UNREGISTERED_SALE" } },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { product: { select: { name: true } }, user: { select: { name: true } } },
      },
    },
  });
  if (!display) notFound();

  const retired = display.status === "RETIRED";
  const showCost = canViewProductCost(user.role);
  const [products, resellers] = retired
    ? [[], []]
    : await Promise.all([
        listPricedProducts(user.tenantId, { resellerId: display.resellerId, onlyInStock: true }),
        prisma.reseller.findMany({
          where: { tenantId: user.tenantId, channel: "DISPLAY", status: { not: "INACTIVE" } },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
      ]);

  const [transfers, pendingPdv, pdvSales, salesByDisplay, suggestions, restockRequest] = await Promise.all([
    resolveItemTransfers(prisma, user.tenantId, display.resellerId, display.items),
    getPendingPdvSales(user.tenantId, display.id),
    prisma.resellerSale.findMany({
      where: { tenantId: user.tenantId, displayId: display.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { items: { select: { name: true, quantity: true } } },
    }),
    getDisplaySalesPeriods(user.tenantId, display.id),
    retired ? Promise.resolve([]) : getRestockSuggestions(user.tenantId, display.id),
    // "Fazer a carga" de um pedido do representante: a carga já abre montada.
    query.pedido && display.resellerId && !retired
      ? prisma.restockRequest.findFirst({
          where: {
            id: query.pedido,
            tenantId: user.tenantId,
            resellerId: display.resellerId,
            status: { in: ["OPEN", "PARTIAL"] },
            OR: [{ displayId: display.id }, { displayId: null }],
          },
          include: { items: { select: { productId: true, quantity: true, fulfilledQuantity: true } } },
        })
      : Promise.resolve(null),
  ]);
  const customPeriod = parseCustomPeriod(query.de, query.ate);
  const [balance, history, customSales, canPayCommission] = await Promise.all([
    getDisplayBalance(user.tenantId, display.id, pendingPdv),
    getDisplayHistory(user.tenantId, display.id),
    customPeriod ? getDisplaySalesBetween(user.tenantId, display.id, customPeriod) : null,
    hasDisplayCashAccess(user),
  ]);
  // O dinheiro e o Pix que ainda estão com ele: a dívida mais a comissão do que está em aberto.
  const openCommission = display.settlements.reduce((acc, s) => acc + (s.paidAt ? 0 : Number(s.commissionAmount)), pendingPdv.gain);
  const maxReceivable = Math.max(0, Math.round((balance.balance + openCommission) * 100) / 100);
  const prefill: LoadPrefill | undefined = restockRequest
    ? {
        label: `Carga do pedido de reposição de ${formatDate(restockRequest.createdAt)}`,
        restockRequestId: restockRequest.id,
        items: restockRequest.items.map((i) => ({
          productId: i.productId,
          quantity: Math.max(0, i.quantity - i.fulfilledQuantity),
        })),
      }
    : query.sugestao === "1" && suggestions.length > 0
      ? {
          label: "Carga montada pela reposição sugerida",
          items: suggestions.map((s) => ({ productId: s.productId, quantity: s.suggested })),
        }
      : undefined;
  const minByProduct = new Map(display.items.map((i) => [i.productId, i.minQuantity]));
  const items = display.items.map((i) => ({
    productId: i.productId,
    name: i.product.name,
    quantity: i.quantity,
    unitPrice: Number(i.unitPrice),
    transferPrice: transfers.get(i.productId) ?? Number(i.unitPrice),
    /** Sem repasse gravado no item nem em tabela: vale o preço inteiro (ganho zero). */
    transferMissing: i.transferPrice === null && transfers.get(i.productId) === Number(i.unitPrice),
  }));
  const units = items.reduce((acc, i) => acc + i.quantity, 0);
  // A carga montada repete o preço/repasse que o produto já tem neste expositor.
  const onDisplay = new Map(items.map((i) => [i.productId, i]));
  if (prefill) {
    prefill.items = prefill.items.map((i) => {
      const current = onDisplay.get(i.productId);
      return current && !current.transferMissing
        ? { ...i, unitPrice: current.unitPrice, transferPrice: current.transferPrice }
        : i;
    });
  }
  const value = items.reduce((acc, i) => acc + i.quantity * i.unitPrice, 0);
  // Custo fica fora de `items`, que vai para o navegador pelo formulário de acerto.
  const costByProduct = new Map(
    showCost ? display.items.map((i) => [i.productId, Number(i.product.costPrice)]) : []
  );
  const costValue = items.reduce((acc, i) => acc + i.quantity * (costByProduct.get(i.productId) ?? 0), 0);
  const missingCost = [...costByProduct.values()].filter((cost) => cost <= 0).length;

  // Mesmo link do card "Portal do Representante" na ficha do revendedor.
  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const portalLoginUrl = `${proto}://${host}/representante/entrar`;
  const reseller = display.reseller;
  const portalStatus = !reseller
    ? null
    : !reseller.portalUsername || !reseller.portalPasswordHash
      ? { label: "Sem acesso criado", variant: "neutral" as const }
      : reseller.portalEnabled
        ? { label: "Acesso liberado", variant: "success" as const }
        : { label: "Acesso bloqueado", variant: "warning" as const };

  const salesPeriods = salesByDisplay.get(display.id) ?? summarizeSalesPeriods([]);
  const week = salesPeriods[salesPeriods.length - 1];
  const lastSettlement = display.settlements[0] ?? null;
  const sections = [
    { href: "#vendas", label: "Vendas", icon: TrendingUp },
    { href: "#produtos", label: "Produtos", icon: Package },
    ...(retired
      ? []
      : [
          { href: "#acerto", label: "Visita / acerto", icon: ClipboardCheck },
          { href: "#carga", label: "Fazer carga", icon: Truck },
        ]),
    { href: "#historico", label: "Histórico / desfazer", icon: History },
  ];

  return (
    <CostVisibilityProvider>
      <div className="space-y-4">
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              {display.code}
              <Badge variant={DISPLAY_STATUS_BADGE[display.status]}>
                {DISPLAY_STATUS_LABELS[display.status]}
              </Badge>
            </span>
          }
          description={
            display.reseller
              ? `${display.reseller.name}${display.installedAt ? ` · instalado em ${formatDate(display.installedAt)}` : ""}`
              : "Ainda na loja — escolha o ponto em “Dados do expositor”."
          }
          actions={
            <>
              <RetireDisplayButton displayId={display.id} retired={retired} />
              <BackLink />
            </>
          }
        />

        <BalancePanel balance={balance} pendingSales={pendingPdv.count} sold={pendingPdv.total} commission={pendingPdv.gain}>
          <ReceiveForm
            displayId={display.id}
            owed={balance.balance}
            pendingSales={pendingPdv.count}
            maxAmount={maxReceivable}
          />
          {canPayCommission && (
            <PayCommissionForm displayId={display.id} amount={Math.max(0, -balance.balance)} pendingSales={pendingPdv.count} />
          )}
        </BalancePanel>

        <section aria-label="Resumo do expositor" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatTile label="Mercadoria (preço de venda)" value={formatBRL(value)} tone="green" icon={Package}>
            <p className="mt-1 text-xs text-text-secondary">{units} un. no expositor</p>
          </StatTile>
          {showCost && (
            <StatTile label="Quanto você gastou (custo real)" value={<CostValue>{formatBRL(costValue)}</CostValue>} tone="violet" icon={PiggyBank}>
              <CostToggle className="mt-2" />
              {missingCost > 0 ? (
                <p className="mt-1 text-xs text-warning">
                  Incompleto: {missingCost} {missingCost === 1 ? "produto" : "produtos"} sem custo.{" "}
                  <Link href="/produtos?category=expositores&cost=missing" className="font-semibold underline">
                    Preencher custos
                  </Link>
                </p>
              ) : (
                <p className="mt-1 text-xs text-text-secondary">O representante não vê este valor</p>
              )}
            </StatTile>
          )}
          <StatTile label="Vendido em 7 dias" value={formatBRL(week.total)} tone="blue" icon={TrendingUp}>
            <p className="mt-1 text-xs text-text-secondary">
              {week.sales} {week.sales === 1 ? "venda" : "vendas"} no portal, com hoje
            </p>
          </StatTile>
          <StatTile
            label="Último acerto"
            value={lastSettlement ? daysAgoLabel(daysSince(lastSettlement.createdAt)) : "Nunca"}
            tone="amber"
            icon={CalendarCheck}
          >
            <p className="mt-1 text-xs text-text-secondary">
              {lastSettlement ? `Feito em ${formatDate(lastSettlement.createdAt)}` : "Nenhum acerto registrado"}
            </p>
          </StatTile>
        </section>

        <nav aria-label="Partes desta página" className="grid grid-cols-2 gap-2 lg:grid-cols-5">
          {sections.map(({ href, label, icon: Icon }) => (
            <a
              key={href}
              href={href}
              className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-surface-elevated px-2 text-center text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
            >
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-brand" />
              {label}
            </a>
          ))}
        </nav>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
          <div className="min-w-0 space-y-4 xl:col-span-3">
            <Card id="vendas" className="scroll-mt-20">
              <SectionTitle icon={TrendingUp}>Quanto vendeu e como pagaram</SectionTitle>
              <SalesPanel periods={salesPeriods} custom={customSales} />
            </Card>
          </div>

          <div className="min-w-0 space-y-4 xl:col-span-2">
            <Card>
              {retired ? (
                <>
                  <SectionTitle icon={Store}>Dados do expositor</SectionTitle>
                  <SummaryList
                    items={[
                      { label: "Código", value: display.code },
                      { label: "Apelido", value: display.name },
                      {
                        label: "Instalado em",
                        value: reseller ? (
                          <Link href={`/expositores/revendedores/${reseller.id}`} className="underline">
                            {reseller.name}
                          </Link>
                        ) : (
                          "Ainda na loja"
                        ),
                      },
                      { label: "Posição no ponto", value: display.location },
                      ...(showCost
                        ? [
                            {
                              label: "Custo do expositor",
                              value: display.acquisitionCost !== null ? <CostValue>{formatBRL(Number(display.acquisitionCost))}</CostValue> : null,
                            },
                          ]
                        : []),
                      { label: "Observações", value: display.notes, full: true },
                    ]}
                  />
                </>
              ) : (
                <InlineEdit
                  heading={<SectionTitle icon={Store}>Dados do expositor</SectionTitle>}
                  name={`expositor ${display.code}`}
                  summary={
                    <>
                      {display.name ? `${display.name} · ` : ""}
                      {reseller ? (
                        <Link href={`/expositores/revendedores/${reseller.id}`} className="underline">
                          {reseller.name}
                        </Link>
                      ) : (
                        "Ainda na loja"
                      )}
                      {display.location ? ` · ${display.location}` : ""}
                    </>
                  }
                >
                  <DisplayForm
                    displayId={display.id}
                    resellers={resellers}
                    defaultValues={{
                      code: display.code,
                      name: display.name ?? "",
                      resellerId: display.resellerId ?? "",
                      location: display.location ?? "",
                      notes: display.notes ?? "",
                      acquisitionCost:
                        showCost && display.acquisitionCost !== null
                          ? Number(display.acquisitionCost).toFixed(2).replace(".", ",")
                          : "",
                    }}
                    showCost={showCost}
                  />
                </InlineEdit>
              )}
            </Card>

            <Card>
              <SectionTitle icon={Globe}>Portal do Representante</SectionTitle>
              {reseller && portalStatus ? (
                <div className="space-y-3 text-sm">
                  <CopyField label="Link de acesso" value={portalLoginUrl} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={portalStatus.variant}>{portalStatus.label}</Badge>
                    {reseller.portalUsername && (
                      <span className="text-text-secondary">
                        Usuário: <span className="font-medium text-foreground">{reseller.portalUsername}</span>
                      </span>
                    )}
                  </div>
                  <Link
                    href={`/expositores/revendedores/${reseller.id}`}
                    className="inline-block text-sm font-medium text-brand hover:underline"
                  >
                    {portalStatus.label === "Sem acesso criado"
                      ? `Criar usuário e senha de ${reseller.name} →`
                      : `Gerenciar usuário e senha de ${reseller.name} →`}
                  </Link>
                </div>
              ) : (
                <p className="text-sm text-text-secondary">
                  Ligue este expositor a um revendedor em “Dados do expositor” para liberar o login e senha do
                  representante.
                </p>
              )}
            </Card>
          </div>
        </div>

        <Card id="produtos" className="scroll-mt-20">
          <SectionTitle icon={Package}>Produtos no expositor agora ({units} un.)</SectionTitle>
          {items.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma mercadoria no expositor.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-text-secondary">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Produto</th>
                    <th className="py-2 pr-2 text-right font-medium">Qtd.</th>
                    {showCost && <th className="py-2 pr-2 text-right font-medium">Custo un.</th>}
                    {showCost && <th className="py-2 pr-2 text-right font-medium">Custo total</th>}
                    <th className="py-2 pr-2 text-right font-medium">Venda</th>
                    <th className="py-2 pr-2 text-right font-medium">Repasse</th>
                    <th className="py-2 pr-2 text-right font-medium">Ganho rev.</th>
                    <th className="py-2 pr-2 text-right font-medium">Total</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.productId} className="border-b border-border last:border-0">
                      <td className="py-2 pr-2 text-foreground">{i.name}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{i.quantity}</td>
                      {showCost &&
                        ((costByProduct.get(i.productId) ?? 0) > 0 ? (
                          <>
                            <td className="py-2 pr-2 text-right text-text-secondary">
                              <CostValue>{formatBRL(costByProduct.get(i.productId) ?? 0)}</CostValue>
                            </td>
                            <td className="py-2 pr-2 text-right font-medium text-foreground">
                              <CostValue>{formatBRL(i.quantity * (costByProduct.get(i.productId) ?? 0))}</CostValue>
                            </td>
                          </>
                        ) : (
                          <td colSpan={2} className="py-2 pr-2 text-right text-xs text-warning">
                            sem custo
                          </td>
                        ))}
                      <td className="py-2 pr-2 text-right text-text-secondary">{formatBRL(i.unitPrice)}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">
                        {i.transferMissing ? (
                          <span className="text-xs text-warning" title="Sem repasse definido: o ganho do revendedor fica zero. Use Editar.">
                            não definido
                          </span>
                        ) : (
                          formatBRL(i.transferPrice)
                        )}
                      </td>
                      <td className="py-2 pr-2 text-right text-success">
                        {formatBRL(unitGain(i.unitPrice, i.transferPrice))}
                      </td>
                      <td className="py-2 pr-2 text-right text-foreground">
                        {formatBRL(i.quantity * i.unitPrice)}
                      </td>
                      <td className="py-2 text-right">
                        {!retired && (
                          <div className="flex items-start justify-end gap-3">
                            <EditItemPriceButton
                              displayId={display.id}
                              productId={i.productId}
                              productName={i.name}
                              unitPrice={i.unitPrice}
                              transferPrice={i.transferMissing ? null : i.transferPrice}
                              resellerName={display.reseller?.name ?? null}
                            />
                            <MinQuantityButton
                              displayId={display.id}
                              productId={i.productId}
                              productName={i.name}
                              current={minByProduct.get(i.productId) ?? 0}
                            />
                            <ReturnItemButton displayId={display.id} productId={i.productId} max={i.quantity} />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
          <div className="min-w-0 space-y-4 xl:col-span-3">
            {!retired && (
              <Card id="acerto" className="scroll-mt-20">
                <SectionTitle icon={ClipboardCheck}>Visita / acerto</SectionTitle>
                <SettlementForm displayId={display.id} items={items} pendingPdv={pendingPdv} credit={balance.credit} />
              </Card>
            )}

            <Card>
              <SectionTitle icon={ShoppingCart}>Vendas no PDV do portal</SectionTitle>
              {pdvSales.length === 0 ? (
                <p className="text-sm text-text-secondary">
                  Nenhuma venda registrada pelo revendedor no portal ainda.
                </p>
              ) : (
                <CollapsibleList
                  items={pdvSales.map((s) => (
                    <li key={s.id} className="flex flex-wrap justify-between gap-2 py-2">
                      <span className={s.status === "CANCELED" ? "text-text-secondary line-through" : "text-text-secondary"}>
                        nº {s.number} · {s.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                      </span>
                      <span className="text-xs text-text-secondary">
                        {formatDateTime(s.createdAt)} · {formatBRL(Number(s.total))} ·{" "}
                        {PAYMENT_LABELS[s.paymentMethod] ?? "Outra forma"} · repasse{" "}
                        {formatBRL(Number(s.transferTotal))}{" "}
                        {s.status === "CANCELED" ? (
                          <Badge variant="neutral">Cancelada</Badge>
                        ) : s.settlementId ? (
                          <Badge variant="success">Acertada</Badge>
                        ) : (
                          <Badge variant="warning">Próximo acerto</Badge>
                        )}
                      </span>
                    </li>
                  ))}
                />
              )}
            </Card>

            <Card>
              <SectionTitle icon={Wallet}>Acertos</SectionTitle>
              {display.settlements.length === 0 ? (
                <p className="text-sm text-text-secondary">Nenhum acerto ainda.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-border text-left text-text-secondary">
                      <tr>
                        <th className="py-2 pr-2 font-medium">Data</th>
                        <th className="py-2 pr-2 text-right font-medium">Un.</th>
                        <th className="py-2 pr-2 text-right font-medium">Bruto</th>
                        <th className="py-2 pr-2 text-right font-medium">Ganho rev.</th>
                        <th className="py-2 pr-2 text-right font-medium">Repasse</th>
                        <th className="py-2 text-right font-medium">Recebimento</th>
                      </tr>
                    </thead>
                    <tbody>
                      {display.settlements.map((s) => (
                        <tr key={s.id} className="border-b border-border last:border-0">
                          <td className="py-2 pr-2 text-text-secondary">
                            {formatDateTime(s.createdAt)}
                            <span className="block text-xs text-text-secondary">{s.user.name}</span>
                          </td>
                          <td className="py-2 pr-2 text-right text-text-secondary">
                            {s.itemsSold}
                            {s.unregisteredItems > 0 && (
                              <span className="block text-xs text-warning">{s.unregisteredItems} sem registro</span>
                            )}
                            {s.returnedItems > 0 && (
                              <span className="block text-xs text-text-secondary">{s.returnedItems} devolvida(s)</span>
                            )}
                          </td>
                          <td className="py-2 pr-2 text-right text-text-secondary">
                            {formatBRL(Number(s.grossAmount))}
                          </td>
                          <td className="py-2 pr-2 text-right text-text-secondary">
                            {formatBRL(Number(s.commissionAmount))}
                          </td>
                          <td className="py-2 pr-2 text-right font-medium text-foreground">
                            {formatBRL(Number(s.netAmount))}
                            {Number(s.lossesCharged) > 0 && (
                              <span className="block text-xs font-normal text-text-secondary">
                                inclui {formatBRL(Number(s.lossesCharged))} de perdas
                              </span>
                            )}
                            {showCost && Number(s.lossesAbsorbed) > 0 && (
                              <span className="block text-xs font-normal text-danger">
                                Eficaz absorveu <CostValue>{formatBRL(Number(s.lossesAbsorbed))}</CostValue>
                              </span>
                            )}
                          </td>
                          <td className="py-2 text-right">
                            {s.paidAt ? (
                              <Badge variant="success">
                                {s.paymentMethod ? paidWithLabel(s.paymentMethod) : "Sem valor"} ·{" "}
                                {formatDate(s.paidAt)}
                              </Badge>
                            ) : (
                              <>
                                {Number(s.paidAmount) > 0 && (
                                  <span className="mb-1 block text-xs text-text-secondary">
                                    pago {formatBRL(Number(s.paidAmount))} de {formatBRL(Number(s.netAmount))}
                                  </span>
                                )}
                                {s.dueDate && (
                                  <span
                                    className={`mb-1 block text-xs ${isPastDue(s.dueDate) ? "font-medium text-danger" : "text-text-secondary"}`}
                                  >
                                    {isPastDue(s.dueDate) ? "vencido em " : "vence em "}
                                    {formatDate(s.dueDate)}
                                  </span>
                                )}
                                <ReceiveSettlementForm
                                  settlementId={s.id}
                                  outstanding={Math.round((Number(s.netAmount) - Number(s.paidAmount)) * 100) / 100}
                                />
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {display.occurrences.length > 0 && (
              <Card>
                <SectionTitle icon={TriangleAlert}>Ocorrências da conferência</SectionTitle>
                <ul className="divide-y divide-border text-sm">
                  {display.occurrences.map((o) => (
                    <li key={o.id} className="py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {o.quantity}x {o.product.name}
                        </span>
                        <Badge variant={o.type === "RETURNED" ? "neutral" : "danger"}>{OCCURRENCE_LABELS[o.type]}</Badge>
                      </div>
                      <p className="text-xs text-text-secondary">
                        {formatDateTime(o.createdAt)}
                        {o.user ? ` · registrado por ${o.user.name}` : ""}
                        {o.responsible ? ` · responsável: ${o.responsible}` : ""}
                      </p>
                      {o.type !== "RETURNED" && (
                        <p className="text-xs text-text-secondary">
                          {o.chargedToReseller
                            ? `Cobrado do revendedor: ${formatBRL(Number(o.chargedAmount))}`
                            : "Absorvido pela Eficaz BR"}
                        </p>
                      )}
                      {o.reason && <p className="text-xs text-text-secondary">“{o.reason}”</p>}
                      {o.photos.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {o.photos.map((url) => (
                            <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt="Foto da ocorrência" className="h-14 w-14 rounded border border-border object-cover" />
                            </a>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>

          <div className="min-w-0 space-y-4 xl:col-span-2">
            {!retired && suggestions.length > 0 && (
              <Card>
                <SectionTitle icon={Sparkles}>Reposição sugerida</SectionTitle>
                <p className="mb-3 text-xs text-text-secondary">
                  Pelo giro dos últimos 30 dias (vendas do PDV e não registradas) até a próxima visita (15 dias) e pelo
                  estoque mínimo de cada produto. É só sugestão — nada é enviado sem confirmar a carga.
                </p>
                <ul className="mb-3 divide-y divide-border text-sm">
                  {suggestions.map((s) => (
                    <li key={s.productId} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <p className="text-foreground">{s.name}</p>
                        <p className="text-xs text-text-secondary">
                          tem {s.onDisplay} · alvo {s.target}
                          {s.reason && <> · {s.reason}</>}
                        </p>
                      </div>
                      <span className={s.suggested > 0 ? "font-semibold text-brand" : "text-xs text-danger"}>
                        {s.suggested > 0 ? `+${s.suggested}` : "sem estoque na loja"}
                      </span>
                    </li>
                  ))}
                </ul>
                {suggestions.some((s) => s.suggested > 0) && (
                  <Link
                    href={`/expositores/${display.id}?sugestao=1#carga`}
                    className="text-sm font-medium text-brand hover:underline"
                  >
                    Usar a sugestão na carga →
                  </Link>
                )}
              </Card>
            )}

            {!retired && (
              <Card id="carga" className="scroll-mt-20">
                <SectionTitle icon={RefreshCw}>Carga / reposição</SectionTitle>
                <LoadForm
                  key={prefill ? `${query.pedido ?? ""}-${query.sugestao ?? ""}` : "vazia"}
                  prefill={prefill}
                  displayId={display.id}
                  resellerName={display.reseller?.name ?? null}
                  canOverrideBlock={user.role === "ADMIN"}
                  products={products.map((p) => ({ ...p, costPrice: showCost ? p.costPrice : null }))}
                />
              </Card>
            )}

            <Card id="historico" className="scroll-mt-20">
              <SectionTitle icon={History}>Histórico do que foi feito</SectionTitle>
              {user.role === "ADMIN" && history.some((h) => h.undo) && (
                <p className="mb-3 text-sm text-text-secondary">
                  Errou? Toque em “Desfazer”. Acertos e recebimentos voltam do mais novo para o mais antigo.
                </p>
              )}
              {history.length === 0 ? (
                <p className="text-sm text-text-secondary">Nada feito ainda.</p>
              ) : (
                <CollapsibleList
                  items={history.map((h) => (
                    <li key={h.key} className="py-3">
                      <p className={h.undone ? "font-semibold text-warning" : "font-semibold text-foreground"}>{h.title}</p>
                      <p className="break-words text-foreground">{h.detail}</p>
                      <p className="text-xs text-text-secondary">
                        {formatDateTime(h.at)} · {h.who}
                      </p>
                      {h.undo && !retired && user.role === "ADMIN" && (
                        <UndoButton
                          displayId={display.id}
                          target={{ kind: h.undo.kind, id: h.undo.id }}
                          confirm={h.undo.confirm}
                          label={`${h.title}, ${h.detail}`}
                        />
                      )}
                    </li>
                  ))}
                />
              )}
            </Card>

            <Card>
              <SectionTitle icon={ArrowLeftRight}>Movimentações</SectionTitle>
              {display.movements.length === 0 ? (
                <p className="text-sm text-text-secondary">Nenhuma movimentação ainda.</p>
              ) : (
                <CollapsibleList
                  items={display.movements.map((m) => (
                    <li key={m.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
                      <span className="text-text-secondary">
                        <Badge
                          variant={
                            m.type === "SOLD"
                              ? "success"
                              : m.type === "LOAD"
                                ? "info"
                                : m.type === "LOSS" || m.type === "SALE_CANCEL"
                                  ? "danger"
                                  : "neutral"
                          }
                          className="mr-2"
                        >
                          {MOVEMENT_LABELS[m.type]}
                        </Badge>
                        {m.quantity}x {m.product.name}
                        {m.resellerSale && (
                          <span className="text-text-secondary"> · venda nº {m.resellerSale.number}</span>
                        )}
                      </span>
                      <span className="shrink-0 text-xs text-text-secondary">
                        {formatDateTime(m.createdAt)} ·{" "}
                        {m.user?.name ?? `${display.reseller?.name ?? "Representante"} (portal)`}
                      </span>
                    </li>
                  ))}
                />
              )}
            </Card>
          </div>
        </div>
      </div>
    </CostVisibilityProvider>
  );
}
