import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { formatBRL, formatDateTime } from "@/lib/format";
import { getMobileEarnings } from "@/modules/br-mobile/mobile-sales-service";
import { listResellerSales } from "@/modules/reseller-portal/pdv-service";
import { PAYMENT_LABELS } from "@/app/(admin)/br-mobile/labels";
import { requireMobileSession } from "../session";

export default async function MobileSalesPage() {
  const { tenantId, resellerId } = await requireMobileSession();
  const [sales, earnings] = await Promise.all([
    listResellerSales(tenantId, resellerId, 60),
    getMobileEarnings(tenantId, resellerId),
  ]);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Minhas vendas</h1>
      <dl className="grid grid-cols-2 gap-3">
        {([["Ganho de hoje", earnings.today], ["Ganho do mês", earnings.month]] as const).map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-brand/60 bg-brand/10 p-4">
            <dt className="text-sm">{label}</dt>
            <dd className="text-2xl font-black tabular-nums text-brand">{formatBRL(value.gain)}</dd>
            <dd className="text-sm text-text-secondary">{value.sales === 1 ? "1 venda" : `${value.sales} vendas`}</dd>
          </div>
        ))}
      </dl>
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
                  {s.status === "CANCELED" ? (
                    <span className="font-bold text-danger">Cancelada</span>
                  ) : (
                    <span className="font-bold text-brand">Você ganhou {formatBRL(s.gain)}</span>
                  )}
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
