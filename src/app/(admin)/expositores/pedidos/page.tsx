import { CircleCheck, Clock, PackageCheck, PackageOpen, RefreshCw } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { listRestockRequests } from "@/modules/reseller-portal/portal-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { NoDisplayPermission } from "../no-permission";
import { RestockRequestList } from "../restock-request-list";
import { BackLink } from "../section-ui";

export default async function PedidosReposicaoPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const requests = await listRestockRequests(user.tenantId);
  const isOpen = (status: string) => status === "OPEN" || status === "PARTIAL";
  const open = requests.filter((r) => isOpen(r.status));
  const handled = requests.filter((r) => !isOpen(r.status));

  const missingUnits = open.reduce(
    (acc, r) => acc + r.items.reduce((sum, i) => sum + Math.max(0, i.quantity - i.fulfilledQuantity), 0),
    0
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pedidos de reposição"
        description="Pedidos feitos pelos representantes no Portal do Representante."
        actions={<BackLink />}
      />

      <section aria-label="Resumo dos pedidos" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile
          label="Aguardando"
          value={String(open.filter((r) => r.status === "OPEN").length)}
          tone="amber"
          icon={Clock}
        >
          <p className="mt-1 text-xs text-text-secondary">Nada carregado ainda</p>
        </StatTile>
        <StatTile
          label="Atendidos em parte"
          value={String(open.filter((r) => r.status === "PARTIAL").length)}
          tone="blue"
          icon={PackageCheck}
        >
          <p className="mt-1 text-xs text-text-secondary">Falta carregar o resto</p>
        </StatTile>
        <StatTile label="Unidades para levar" value={String(missingUnits)} tone="violet" icon={PackageOpen}>
          <p className="mt-1 text-xs text-text-secondary">Somando os pedidos abertos</p>
        </StatTile>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <SectionTitle icon={RefreshCw}>Pedidos abertos ({open.length})</SectionTitle>
          <RestockRequestList requests={open} />
        </Card>
        <Card>
          <SectionTitle icon={CircleCheck}>Tratados recentemente</SectionTitle>
          <RestockRequestList requests={handled} />
        </Card>
      </div>
    </div>
  );
}
