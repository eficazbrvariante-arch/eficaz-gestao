import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canEditCommission, canManageDisplays, canManageEmployeeLedger } from "@/lib/permissions";
import { getProductCostAccess } from "@/modules/products/product-cost-access";
import { ProductForm } from "../product-form";

export default async function NovoProdutoPage() {
  const user = await requireUser();
  const [categories, brands, suppliers, costAccess] = await Promise.all([
    prisma.category.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    prisma.brand.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    getProductCostAccess(user),
  ]);

  return (
    <div>
      <h1 className="mb-6 text-xl font-semibold text-foreground">Novo produto</h1>
      <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <ProductForm
          categories={categories}
          brands={brands}
          suppliers={suppliers}
          canManageCommission={canManageEmployeeLedger(user.role)}
          canEditCommission={canEditCommission(user.role)}
          showCostField={costAccess.canEnterOnCreate}
          showDisplayPriceField={canManageDisplays(user.role)}
        />
      </div>
    </div>
  );
}
