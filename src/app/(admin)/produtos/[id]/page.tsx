import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { toDateTimeLocalValue } from "@/lib/format";
import { canEditCommission, canManageDisplays, canManageEmployeeLedger } from "@/lib/permissions";
import { getProductCostAccess } from "@/modules/products/product-cost-access";
import { ProductForm } from "../product-form";

export default async function EditarProdutoPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();

  const [product, categories, brands, suppliers, costAccess] = await Promise.all([
    prisma.product.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        images: { orderBy: { order: "asc" } },
        variants: true,
        resellerDefaultPrice: { select: { transferPrice: true } },
      },
    }),
    prisma.category.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    prisma.brand.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    prisma.supplier.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: "asc" } }),
    getProductCostAccess(user),
  ]);

  if (!product) notFound();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold text-foreground">Editar produto</h1>
        <Link
          href={`/produtos/${product.id}/avaliacoes`}
          className="text-sm text-text-muted hover:underline"
        >
          Avaliações →
        </Link>
      </div>
      <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <ProductForm
          productId={product.id}
          categories={categories}
          brands={brands}
          suppliers={suppliers}
          canManageCommission={canManageEmployeeLedger(user.role)}
          canEditCommission={canEditCommission(user.role)}
          showCostField={costAccess.canView}
          showDisplayPriceField={canManageDisplays(user.role)}
          defaultValues={{
            name: product.name,
            internalCode: product.internalCode ?? "",
            barcode: product.barcode ?? "",
            categoryId: product.categoryId ?? "",
            brandId: product.brandId ?? "",
            supplierId: product.supplierId ?? "",
            description: product.description ?? "",
            // Sem acesso, vai 0 (o servidor ignora) — o custo real nunca sai do servidor.
            costPrice: costAccess.canView ? Number(product.costPrice) : 0,
            salePrice: Number(product.salePrice),
            promoPrice: product.promoPrice ? Number(product.promoPrice) : undefined,
            displayTransferPrice:
              canManageDisplays(user.role) && product.resellerDefaultPrice?.transferPrice != null
                ? Number(product.resellerDefaultPrice.transferPrice)
                : undefined,
            commissionEnabled: product.commissionEnabled,
            commissionType: product.commissionType,
            commissionPercent:
              product.commissionPercent !== null ? Number(product.commissionPercent) : undefined,
            commissionFixedAmount:
              product.commissionFixedAmount !== null
                ? Number(product.commissionFixedAmount)
                : undefined,
            promoStartedAt: product.promoStartedAt
              ? toDateTimeLocalValue(product.promoStartedAt)
              : "",
            promoEndsAt: product.promoEndsAt ? toDateTimeLocalValue(product.promoEndsAt) : "",
            promoStockLimit: product.promoStockLimit ?? undefined,
            stockQty: product.stockQty,
            minStock: product.minStock,
            active: product.active,
            showInCatalog: product.showInCatalog,
            isFeatured: product.isFeatured,
            featuredOrder: product.featuredOrder ?? undefined,
            featuredUntil: product.featuredUntil ? toDateTimeLocalValue(product.featuredUntil) : "",
            images: product.images.map((image) => image.url),
            variants: product.variants.map((v) => ({
              name: v.name,
              sku: v.sku ?? "",
              barcode: v.barcode ?? "",
              priceAdjustment: Number(v.priceAdjustment),
              stockQty: v.stockQty,
            })),
          }}
        />
      </div>
    </div>
  );
}
