import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import {
  getDisplayBalance,
  getDisplaySalesPeriods,
  getPendingPdvSales,
  getRestockSuggestions,
  listPricedProducts,
  resolveItemTransfers,
} from "@/modules/displays/display-service";
import { summarizeSalesPeriods } from "@/modules/displays/sales-periods";
import { unitGain } from "@/modules/displays/transfer";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CopyField } from "@/components/ui/copy-field";
import { NoDisplayPermission } from "../no-permission";
import { DisplayForm } from "../display-form";
import {
  DISPLAY_STATUS_BADGE,
  DISPLAY_STATUS_LABELS,
  MOVEMENT_LABELS,
  PAYMENT_LABELS,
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
import { SalesPanel } from "./sales-panel";
import { BalancePanel } from "./balance-panel";
import { LoadForm, type LoadPrefill } from "./load-form";

/** Acerto vencido (fora do render, para o componente continuar puro). */
function isPastDue(date: Date) {
  return date.getTime() < Date.now();
}

export default async function ExpositorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pedido?: string; sugestao?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const display = await prisma.display.findFirst({
    where: { id, tenantId: user.tenantId },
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
          where: { tenantId: user.tenantId, status: { not: "INACTIVE" } },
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
  const balance = await getDisplayBalance(user.tenantId, display.id, pendingPdv);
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

  return (
    <div>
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
            <Link
              href="/expositores"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Voltar
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          <Card id="vendas" className="scroll-mt-20">
            <CardTitle>Quanto vendeu e como pagaram</CardTitle>
            <BalancePanel balance={balance} pendingSales={pendingPdv.count} />
            <SalesPanel periods={salesByDisplay.get(display.id) ?? summarizeSalesPeriods([])} />
          </Card>

          <Card>
            <CardTitle>
              No expositor agora · {units} un. · {formatBRL(value)}
            </CardTitle>
            {showCost && items.length > 0 && (
              <dl className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-border bg-surface-elevated p-3">
                  <dt className="text-sm text-text-secondary">Valor de venda (o que o vendedor vê)</dt>
                  <dd className="text-xl font-bold tabular-nums text-foreground">{formatBRL(value)}</dd>
                </div>
                <div className="rounded-xl border border-border bg-surface-elevated p-3">
                  <dt className="text-sm text-text-secondary">Quanto você gastou (custo real)</dt>
                  <dd className="text-xl font-bold tabular-nums text-foreground">{formatBRL(costValue)}</dd>
                  {missingCost > 0 && (
                    <dd className="mt-1 text-xs text-warning">
                      Incompleto: {missingCost} {missingCost === 1 ? "produto" : "produtos"} sem custo.{" "}
                      <Link href="/produtos?category=expositores&cost=missing" className="font-semibold underline">
                        Preencher custos
                      </Link>
                    </dd>
                  )}
                </div>
              </dl>
            )}
            {items.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhuma mercadoria no expositor.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border text-left text-text-muted">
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
                                {formatBRL(costByProduct.get(i.productId) ?? 0)}
                              </td>
                              <td className="py-2 pr-2 text-right font-medium text-foreground">
                                {formatBRL(i.quantity * (costByProduct.get(i.productId) ?? 0))}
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

          {!retired && (
            <Card>
              <CardTitle>Visita / acerto</CardTitle>
              <SettlementForm displayId={display.id} items={items} pendingPdv={pendingPdv} />
            </Card>
          )}

          <Card>
            <CardTitle>Vendas no PDV do portal</CardTitle>
            {pdvSales.length === 0 ? (
              <p className="text-sm text-text-muted">
                Nenhuma venda registrada pelo revendedor no portal ainda.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {pdvSales.map((s) => (
                  <li key={s.id} className="flex flex-wrap justify-between gap-2">
                    <span className={s.status === "CANCELED" ? "text-text-muted line-through" : "text-text-secondary"}>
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
              </ul>
            )}
          </Card>

          <Card>
            <CardTitle>Acertos</CardTitle>
            {display.settlements.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhum acerto ainda.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border text-left text-text-muted">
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
                          <span className="block text-xs text-text-muted">{s.user.name}</span>
                        </td>
                        <td className="py-2 pr-2 text-right text-text-secondary">
                          {s.itemsSold}
                          {s.unregisteredItems > 0 && (
                            <span className="block text-xs text-warning">{s.unregisteredItems} sem registro</span>
                          )}
                          {s.returnedItems > 0 && (
                            <span className="block text-xs text-text-muted">{s.returnedItems} devolvida(s)</span>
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
                            <span className="block text-xs font-normal text-text-muted">
                              inclui {formatBRL(Number(s.lossesCharged))} de perdas
                            </span>
                          )}
                          {showCost && Number(s.lossesAbsorbed) > 0 && (
                            <span className="block text-xs font-normal text-danger">
                              Eficaz absorveu {formatBRL(Number(s.lossesAbsorbed))}
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-right">
                          {s.paidAt ? (
                            <Badge variant="success">
                              {s.paymentMethod ? PAYMENT_LABELS[s.paymentMethod] : "Sem valor"} ·{" "}
                              {formatDate(s.paidAt)}
                            </Badge>
                          ) : (
                            <>
                              {Number(s.paidAmount) > 0 && (
                                <span className="mb-1 block text-xs text-text-muted">
                                  pago {formatBRL(Number(s.paidAmount))} de {formatBRL(Number(s.netAmount))}
                                </span>
                              )}
                              {s.dueDate && (
                                <span
                                  className={`mb-1 block text-xs ${isPastDue(s.dueDate) ? "font-medium text-danger" : "text-text-muted"}`}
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
              <CardTitle>Ocorrências da conferência</CardTitle>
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
                    {o.reason && <p className="text-xs text-text-muted">“{o.reason}”</p>}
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

        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardTitle>Portal do Representante</CardTitle>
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
              <p className="text-sm text-text-muted">
                Ligue este expositor a um revendedor em “Dados do expositor” para liberar o login e senha do
                representante.
              </p>
            )}
          </Card>

          {!retired && suggestions.length > 0 && (
            <Card>
              <CardTitle>Reposição sugerida</CardTitle>
              <p className="mb-3 text-xs text-text-muted">
                Pelo giro dos últimos 30 dias (vendas do PDV e não registradas) até a próxima visita (15 dias) e pelo
                estoque mínimo de cada produto. É só sugestão — nada é enviado sem confirmar a carga.
              </p>
              <ul className="mb-3 divide-y divide-border text-sm">
                {suggestions.map((s) => (
                  <li key={s.productId} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="text-foreground">{s.name}</p>
                      <p className="text-xs text-text-muted">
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
            <Card>
              <CardTitle>
                <span id="carga">Carga / reposição</span>
              </CardTitle>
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

          {!retired && (
            <Card>
              <CardTitle>Dados do expositor</CardTitle>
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
            </Card>
          )}

          <Card>
            <CardTitle>Movimentações</CardTitle>
            {display.movements.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhuma movimentação ainda.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {display.movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-2">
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
                        <span className="text-text-muted"> · venda nº {m.resellerSale.number}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-text-muted">
                      {formatDateTime(m.createdAt)} ·{" "}
                      {m.user?.name ?? `${display.reseller?.name ?? "Representante"} (portal)`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
