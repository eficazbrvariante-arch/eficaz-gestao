import { Package, Percent, Tag } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { listPricedProducts } from "@/modules/displays/display-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { NoDisplayPermission } from "../no-permission";
import { PriceTableEditor } from "../price-table-editor";
import { BackLink } from "../section-ui";

export default async function TabelaPrecosPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const showCost = canViewProductCost(user.role);
  const products = await listPricedProducts(user.tenantId);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tabela de preço dos revendedores"
        description="Preço de venda e repasse padrão, que valem para todos os revendedores."
        actions={<BackLink />}
      />

      <section aria-label="Resumo da tabela" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatTile label="Produtos na lista" value={String(products.length)} tone="blue" icon={Package} />
        <StatTile
          label="Com preço de venda próprio"
          value={String(products.filter((p) => p.defaultPrice !== null).length)}
          tone="green"
          icon={Tag}
        >
          <p className="mt-1 text-xs text-text-secondary">Os outros usam o preço da loja</p>
        </StatTile>
        <StatTile
          label="Com repasse definido"
          value={String(products.filter((p) => p.defaultTransfer !== null).length)}
          tone="violet"
          icon={Percent}
        >
          <p className="mt-1 text-xs text-text-secondary">Nos outros, você define na carga</p>
        </StatTile>
      </section>

      <Card>
        <SectionTitle icon={Tag}>Preços padrão</SectionTitle>
        <div className="mb-4 rounded-xl border border-border bg-surface-elevated p-4 text-sm text-text-secondary">
          <p>
            <strong className="text-foreground">Exemplo:</strong> venda R$ 20,00 e repasse R$ 9,00. O revendedor ganha
            R$ 11,00 (55%).
          </p>
          <p className="mt-1">Se um revendedor tiver valor próprio na ficha dele, vale o dele no lugar destes.</p>
        </div>
        <PriceTableEditor
          rows={products.map((p) => ({ ...p, costPrice: showCost ? p.costPrice : null }))}
        />
      </Card>
    </div>
  );
}
