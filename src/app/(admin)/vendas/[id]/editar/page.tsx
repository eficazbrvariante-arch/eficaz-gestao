import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { canReviseSale } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { listActiveEmployeesAction } from "@/app/(admin)/ponto/actions";
import { saleRevisionBlock, type RevisableMethod } from "@/modules/sales/sale-revision";
import { EditSaleForm } from "./edit-sale-form";

export default async function EditarVendaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canReviseSale(user.role)) redirect("/dashboard");

  const sale = await prisma.sale.findFirst({
    where: { id, tenantId: user.tenantId },
    include: {
      items: {
        include: {
          product: { select: { category: { select: { name: true } } } },
          defects: { select: { id: true }, take: 1 },
        },
      },
      payments: true,
      customer: { select: { name: true } },
      seller: { select: { name: true } },
      cashRegister: { select: { status: true } },
      commissionPayment: { select: { saleId: true } },
    },
  });
  if (!sale) notFound();

  const block = saleRevisionBlock({
    status: sale.status,
    registerStatus: sale.cashRegister.status,
    methods: sale.payments.map((p) => p.method),
    total: Number(sale.total),
    convenioDiscount: Number(sale.convenioDiscount),
    commissionPaid: sale.commissionPayment !== null,
  });

  const employees = block ? [] : await listActiveEmployeesAction();

  return (
    <div className="max-w-4xl">
      <PageHeader
        title={`Editar venda #${sale.number}`}
        description={`${formatDateTime(sale.createdAt)} · ${sale.customer?.name ?? "Consumidor final"} · Vendedor: ${sale.seller.name}`}
        actions={
          <Link
            href="/vendas"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar para vendas
          </Link>
        }
      />
      {block ? (
        <p className="rounded-xl border border-border bg-surface p-5 text-sm text-foreground">{block}</p>
      ) : (
        <EditSaleForm
          // Recomeça do zero se a venda mudou por outra pessoa enquanto a tela estava aberta.
          key={sale.editedAt?.getTime() ?? 0}
          saleId={sale.id}
          total={Number(sale.total)}
          employees={employees.map(({ id, name }) => ({ id, name }))}
          needsPhoto={user.role !== "ADMIN"}
          items={sale.items.map((item) => ({
            itemId: item.id,
            productId: item.productId,
            variantId: item.variantId,
            name: item.nameSnapshot,
            categoryName: item.product.category?.name ?? null,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            discount: Number(item.discount),
            locked: item.defects.length > 0,
          }))}
          payments={sale.payments.map((p) => ({
            method: p.method as RevisableMethod,
            amount: Number(p.amount),
          }))}
        />
      )}
    </div>
  );
}
