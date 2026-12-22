import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { adminGate } from "../../admin-gate";
import { SaleReceipt } from "../../../sale-receipt";

/**
 * Segunda via do comprovante de uma venda do PDV do portal (imprimir ou
 * compartilhar de novo). Só vendas do próprio representante: a busca filtra
 * pelo `resellerId` da sessão.
 */
export default async function RepresentanteComprovantePage({ params }: { params: Promise<{ id: string }> }) {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const { id } = await params;
  const receipt = await getResellerReceipt(session.tenantId, session.resellerId, id);
  if (!receipt) notFound();

  return (
    <div>
      <Link
        href="/representante/admin/vendas"
        className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-green-700 hover:underline print:hidden"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar ao histórico de vendas
      </Link>
      <SaleReceipt receipt={receipt} />
    </div>
  );
}
