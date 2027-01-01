import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { todayRange } from "@/lib/format";
import { getResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { SaleReceipt } from "../../../sale-receipt";
import { cancelMobileSaleAction } from "../../actions";
import { SaleCustomer } from "../../sale-customer";
import { ConfirmButton } from "../../confirm-button";
import { requireMobileSession } from "../../session";

export default async function MobileSalePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { tenantId, resellerId } = await requireMobileSession();
  const [receipt, sale] = await Promise.all([
    getResellerReceipt(tenantId, resellerId, id),
    prisma.resellerSale.findFirst({
      where: { id, tenantId, resellerId },
      select: { closingId: true, settlementId: true },
    }),
  ]);
  if (!receipt || !sale) notFound();
  const canCancel =
    receipt.status === "COMPLETED" && !sale.closingId && !sale.settlementId && receipt.createdAt >= todayRange().start;

  return (
    <div className="space-y-5">
      <Link
        href="/representante/mobile/vendas"
        className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 font-semibold print:hidden"
      >
        <ArrowLeft aria-hidden="true" className="h-5 w-5" />
        Minhas vendas
      </Link>
      <SaleReceipt receipt={receipt}>
        {receipt.status === "COMPLETED" && <SaleCustomer saleId={receipt.id} firstName={receipt.customerFirstName} />}
      </SaleReceipt>
      <div className="print:hidden">
        {canCancel ? (
          <ConfirmButton
            label="Cancelar esta venda"
            question={
              receipt.paymentMethod === "CASH"
                ? "Devolva o dinheiro ao cliente e pegue o produto de volta. Ele volta para a sua mochila."
                : "Primeiro faça o estorno na maquininha e pegue o produto de volta. Ele volta para a sua mochila."
            }
            confirmLabel="Já devolvi, cancelar a venda"
            action={cancelMobileSaleAction.bind(null, id)}
          />
        ) : (
          receipt.status === "COMPLETED" && (
            <p className="text-center text-sm text-text-secondary">
              Venda fechada ou de outro dia. Para cancelar, fale com a loja.
            </p>
          )
        )}
      </div>
    </div>
  );
}
