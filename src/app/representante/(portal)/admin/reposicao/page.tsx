import { portalDisplayLabel } from "@/modules/reseller-portal/display-label";
import { prisma } from "@/lib/prisma";
import { getPortalCatalog } from "@/modules/reseller-portal/portal-service";
import { PortalPageTitle } from "../../../portal-shell";
import { adminGate } from "../admin-gate";
import { getRestockSuggestions } from "@/modules/displays/display-service";
import { CatalogCart, type PortalRestockSuggestion } from "./catalog-cart";

const REQUEST_STATUS = {
  OPEN: { label: "Aguardando", className: "bg-amber-100 text-amber-800" },
  PARTIAL: { label: "Parcialmente atendido", className: "bg-sky-100 text-sky-800" },
  DONE: { label: "Atendido", className: "bg-green-100 text-green-800" },
  CANCELED: { label: "Cancelado", className: "bg-neutral-100 text-neutral-600" },
} as const;

export default async function RepresentanteReposicaoPage({
  searchParams,
}: {
  searchParams: Promise<{ expositor?: string }>;
}) {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const { expositor } = await searchParams;

  const [catalog, displays, requests] = await Promise.all([
    getPortalCatalog(session.tenantId, session.resellerId),
    prisma.display.findMany({
      where: { tenantId: session.tenantId, resellerId: session.resellerId, status: { not: "RETIRED" } },
      select: { id: true, code: true },
      orderBy: { code: "asc" },
    }),
    prisma.restockRequest.findMany({
      where: { tenantId: session.tenantId, resellerId: session.resellerId },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { items: { include: { product: { select: { name: true } } } } },
    }),
  ]);
  const suggestionLists = await Promise.all(displays.map((d) => getRestockSuggestions(session.tenantId, d.id)));
  const suggestions: Record<string, PortalRestockSuggestion[]> = Object.fromEntries(
    displays.map((d, idx) => [
      d.id,
      suggestionLists[idx].map((s) => ({ productId: s.productId, name: s.name, suggested: s.suggested, reason: s.reason })),
    ])
  );

  return (
    <div className="space-y-8">
      <div>
        <PortalPageTitle
          title="Reposição"
          description={`Produtos da ${session.tenantName} com preço de venda, repasse e o seu ganho. Escolha as quantidades e envie o pedido.`}
        />
        <CatalogCart
          catalog={catalog}
          displays={displays.map((d, i) => ({ id: d.id, label: portalDisplayLabel(i, displays.length) }))}
          defaultDisplayId={displays.some((d) => d.id === expositor) ? expositor! : (displays[0]?.id ?? "")}
          suggestions={suggestions}
        />
      </div>

      <section className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-lg font-bold text-neutral-900">Pedidos enviados</h2>
        {requests.length === 0 ? (
          <p className="text-neutral-600">Nenhum pedido ainda.</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="text-neutral-900">
                    {r.items
                      .map((i) =>
                        r.status === "PARTIAL"
                          ? `${i.quantity}x ${i.product.name} (${i.fulfilledQuantity} entregue)`
                          : `${i.quantity}x ${i.product.name}`
                      )
                      .join(", ")}
                  </p>
                  <p className="text-xs text-neutral-500">{r.createdAt.toLocaleDateString("pt-BR")}</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${REQUEST_STATUS[r.status].className}`}>
                  {REQUEST_STATUS[r.status].label}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
