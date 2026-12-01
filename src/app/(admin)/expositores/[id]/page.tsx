import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { listPricedProducts } from "@/modules/displays/display-service";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { NoDisplayPermission } from "../no-permission";
import { DisplayForm } from "../display-form";
import {
  DISPLAY_STATUS_BADGE,
  DISPLAY_STATUS_LABELS,
  MOVEMENT_LABELS,
  PAYMENT_LABELS,
} from "../labels";
import {
  LoadForm,
  ReceiveSettlementForm,
  RetireDisplayButton,
  ReturnItemButton,
  SettlementForm,
} from "./stock-forms";

export default async function ExpositorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const display = await prisma.display.findFirst({
    where: { id, tenantId: user.tenantId },
    include: {
      reseller: true,
      items: {
        where: { quantity: { gt: 0 } },
        include: { product: { select: { name: true } } },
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

  const items = display.items.map((i) => ({
    productId: i.productId,
    name: i.product.name,
    quantity: i.quantity,
    unitPrice: Number(i.unitPrice),
  }));
  const units = items.reduce((acc, i) => acc + i.quantity, 0);
  const value = items.reduce((acc, i) => acc + i.quantity * i.unitPrice, 0);
  const commissionPercent = Number(display.reseller?.commissionPercent ?? 0);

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
            ? `${display.reseller.name}${display.installedAt ? ` · instalado em ${formatDate(display.installedAt)}` : ""} · comissão ${commissionPercent}%`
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
          <Card>
            <CardTitle>
              No expositor agora · {units} un. · {formatBRL(value)}
            </CardTitle>
            {items.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhuma mercadoria no expositor.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-text-muted">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Produto</th>
                    <th className="py-2 pr-2 text-right font-medium">Qtd.</th>
                    <th className="py-2 pr-2 text-right font-medium">Preço</th>
                    <th className="py-2 pr-2 text-right font-medium">Total</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.productId} className="border-b border-border last:border-0">
                      <td className="py-2 pr-2 text-foreground">{i.name}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{i.quantity}</td>
                      <td className="py-2 pr-2 text-right text-text-secondary">{formatBRL(i.unitPrice)}</td>
                      <td className="py-2 pr-2 text-right text-foreground">
                        {formatBRL(i.quantity * i.unitPrice)}
                      </td>
                      <td className="py-2 text-right">
                        {!retired && (
                          <ReturnItemButton displayId={display.id} productId={i.productId} max={i.quantity} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          {!retired && (
            <Card>
              <CardTitle>Visita / acerto</CardTitle>
              <SettlementForm displayId={display.id} items={items} commissionPercent={commissionPercent} />
            </Card>
          )}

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
                      <th className="py-2 pr-2 text-right font-medium">Comissão</th>
                      <th className="py-2 pr-2 text-right font-medium">Líquido</th>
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
                        <td className="py-2 pr-2 text-right text-text-secondary">{s.itemsSold}</td>
                        <td className="py-2 pr-2 text-right text-text-secondary">
                          {formatBRL(Number(s.grossAmount))}
                        </td>
                        <td className="py-2 pr-2 text-right text-text-secondary">
                          {formatBRL(Number(s.commissionAmount))}
                        </td>
                        <td className="py-2 pr-2 text-right font-medium text-foreground">
                          {formatBRL(Number(s.netAmount))}
                        </td>
                        <td className="py-2 text-right">
                          {s.paidAt ? (
                            <Badge variant="success">
                              {s.paymentMethod ? PAYMENT_LABELS[s.paymentMethod] : "Sem valor"} ·{" "}
                              {formatDate(s.paidAt)}
                            </Badge>
                          ) : (
                            <ReceiveSettlementForm settlementId={s.id} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6 xl:col-span-2">
          {!retired && (
            <Card>
              <CardTitle>Carga / reposição</CardTitle>
              <LoadForm
                displayId={display.id}
                resellerName={display.reseller?.name ?? null}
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
                }}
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
                        variant={m.type === "SOLD" ? "success" : m.type === "LOAD" ? "info" : "neutral"}
                        className="mr-2"
                      >
                        {MOVEMENT_LABELS[m.type]}
                      </Badge>
                      {m.quantity}x {m.product.name}
                    </span>
                    <span className="shrink-0 text-xs text-text-muted">
                      {formatDateTime(m.createdAt)} · {m.user.name}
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
