import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { getPortalCatalog } from "@/modules/reseller-portal/portal-service";
import { CatalogCart } from "./catalog-cart";

export default async function RepresentanteCatalogoPage({
  searchParams,
}: {
  searchParams: Promise<{ expositor?: string }>;
}) {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  const { expositor } = await searchParams;

  const [catalog, displays] = await Promise.all([
    getPortalCatalog(session.tenantId, session.resellerId),
    prisma.display.findMany({
      where: { tenantId: session.tenantId, resellerId: session.resellerId, status: { not: "RETIRED" } },
      select: { id: true, code: true },
      orderBy: { code: "asc" },
    }),
  ]);

  return (
    <div>
      <h1 className="text-xl font-semibold text-slate-900">Catálogo e reposição</h1>
      <p className="mb-6 text-sm text-slate-500">
        Produtos da {session.tenantName} com o valor que ela cobra de você. Escolha as quantidades e envie o pedido de
        reposição.
      </p>
      <CatalogCart
        catalog={catalog}
        displays={displays}
        defaultDisplayId={displays.some((d) => d.id === expositor) ? expositor! : (displays[0]?.id ?? "")}
      />
    </div>
  );
}
