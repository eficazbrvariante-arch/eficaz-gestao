import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { listPricedProducts } from "@/modules/displays/display-service";
import { NoDisplayPermission } from "../no-permission";
import { PriceTableEditor } from "../price-table-editor";

export default async function TabelaPrecosPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const showCost = canViewProductCost(user.role);
  const products = await listPricedProducts(user.tenantId);

  return (
    <div>
      <PageHeader
        title="Tabela de preço dos revendedores"
        description="Preço padrão cobrado dos revendedores por produto. Cada revendedor pode ter um preço próprio, que vale no lugar deste. Sem preço aqui, vale o preço da loja."
        actions={
          <Link
            href="/expositores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />
      <Card>
        <PriceTableEditor
          rows={products.map((p) => ({ ...p, costPrice: showCost ? p.costPrice : null }))}
        />
      </Card>
    </div>
  );
}
