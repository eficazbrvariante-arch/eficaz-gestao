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
import { listPricedProducts } from "@/modules/displays/display-service";
import { listRestockRequests } from "@/modules/reseller-portal/portal-service";
import { PortalAccessForm } from "../../portal-access-form";
import { RestockRequestList } from "../../restock-request-list";
import { NoDisplayPermission } from "../../no-permission";
import { PriceTableEditor } from "../../price-table-editor";
import { PortalPinForm } from "../../portal-pin-form";
import { ResellerForm } from "../../reseller-form";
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

  const headerList = await headers();
  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const loginUrl = `${proto}://${host}/representante/entrar`;

  const totalNet = reseller.settlements.reduce((acc, s) => acc + Number(s.netAmount), 0);
  const pending = reseller.settlements
    .filter((s) => !s.paidAt)
    .reduce((acc, s) => acc + Number(s.netAmount), 0);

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
              addressCity: reseller.addressCity ?? "",
              status: reseller.status,
              notes: reseller.notes ?? "",
            }}
          />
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
