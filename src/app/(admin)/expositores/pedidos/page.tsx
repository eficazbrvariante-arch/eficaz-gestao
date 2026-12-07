import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { listRestockRequests } from "@/modules/reseller-portal/portal-service";
import { NoDisplayPermission } from "../no-permission";
import { RestockRequestList } from "../restock-request-list";

export default async function PedidosReposicaoPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const requests = await listRestockRequests(user.tenantId);
  const isOpen = (status: string) => status === "OPEN" || status === "PARTIAL";
  const open = requests.filter((r) => isOpen(r.status));
  const handled = requests.filter((r) => !isOpen(r.status));

  return (
    <div>
      <PageHeader
        title="Pedidos de reposição"
        description="Pedidos feitos pelos representantes no Portal do Representante."
        actions={
          <Link
            href="/expositores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle>Aguardando ({open.length})</CardTitle>
          <RestockRequestList requests={open} />
        </Card>
        <Card>
          <CardTitle>Tratados recentemente</CardTitle>
          <RestockRequestList requests={handled} />
        </Card>
      </div>
    </div>
  );
}
