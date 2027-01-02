import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatBRL, formatDateTime } from "@/lib/format";
import { listResellerSales } from "@/modules/reseller-portal/pdv-service";
import { PAYMENT_LABELS } from "@/app/(admin)/br-mobile/labels";
import { requireMobileSession } from "../session";

export default async function MobileSalesPage() {
  const { tenantId, resellerId } = await requireMobileSession();
  const sales = await listResellerSales(tenantId, resellerId, 60);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Minhas vendas</h1>
      {sales.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-5 text-text-secondary">Nenhuma venda ainda.</p>
      ) : (
        <ul className="space-y-3">
          {sales.map((s) => (
            <li key={s.id}>
              <Link
                href={`/representante/mobile/vendas/${s.id}`}
                className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 hover:bg-surface-hover"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-text-secondary">
                    {formatDateTime(s.createdAt)} · nº {s.number}
                  </span>
                  <span className="block font-bold leading-tight">{s.items}</span>
                  <span className="block">
                    {formatBRL(s.total)} · {PAYMENT_LABELS[s.paymentMethod] ?? s.paymentMethod}
                  </span>
                  {s.status === "CANCELED" && <span className="font-bold text-danger">Cancelada</span>}
                  {s.machineMissing && s.status !== "CANCELED" && (
                    <span className="block text-sm text-warning">A loja não achou este pagamento na maquininha. Entrou como dinheiro.</span>
                  )}
                </span>
                <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0 text-text-secondary" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
