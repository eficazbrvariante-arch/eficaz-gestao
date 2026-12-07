import Link from "next/link";
import { notFound } from "next/navigation";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { formatCustomerPhone } from "@/lib/validations/display";
import { getResellerCustomer } from "@/modules/reseller-portal/customer-service";
import { PortalCard, PortalPageTitle } from "../../../../portal-shell";
import { adminGate } from "../../admin-gate";
import { CustomerEditForm } from "./customer-edit-form";

export default async function RepresentanteClientePage({ params }: { params: Promise<{ id: string }> }) {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const { id } = await params;
  const customer = await getResellerCustomer(session.tenantId, session.resellerId, id);
  if (!customer) notFound();

  const stats = [
    { label: "Compras", value: String(customer.purchases) },
    { label: "Total comprado", value: formatBRL(customer.totalSpent) },
    { label: "Ticket médio", value: formatBRL(customer.averageTicket) },
    { label: "Última compra", value: customer.lastPurchaseAt ? formatDate(customer.lastPurchaseAt) : "—" },
  ];

  return (
    <div>
      <Link href="/representante/admin/clientes" className="mb-2 inline-block text-sm text-green-700 hover:underline">
        ← Clientes
      </Link>
      <PortalPageTitle
        title={customer.name}
        description={`${formatCustomerPhone(customer.phone)}${customer.instagram ? ` · @${customer.instagram}` : ""}`}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
            <p className="text-xs text-neutral-500">{s.label}</p>
            <p className="text-xl font-bold text-neutral-900">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <PortalCard title="Compras">
          {customer.sales.length === 0 ? (
            <p className="text-neutral-600">Nenhuma compra ligada a este cliente ainda.</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {customer.sales.map((s) => (
                <li key={s.id} className={`py-2 text-sm ${s.status === "CANCELED" ? "text-neutral-400" : ""}`}>
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold">
                      Venda nº {s.number}
                      {s.status === "CANCELED" && " · cancelada"}
                    </span>
                    <span className="font-semibold">{formatBRL(s.total)}</span>
                  </div>
                  <p className="text-xs text-neutral-500">
                    {formatDateTime(s.createdAt)} · {s.items}
                    {s.discountTotal > 0 && ` · desconto ${formatBRL(s.discountTotal)}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>

        <PortalCard title="Dados do cliente">
          <CustomerEditForm
            customer={{
              id: customer.id,
              name: customer.name,
              phone: formatCustomerPhone(customer.phone),
              birthDay: customer.birthDay,
              birthMonth: customer.birthMonth,
              instagram: customer.instagram,
              acceptsWhatsapp: customer.acceptsWhatsapp,
              acceptsPromotions: customer.acceptsPromotions,
            }}
          />
          <p className="mt-3 text-xs text-neutral-500">
            Cadastrado em {formatDate(customer.createdAt)}
            {customer.consentAt ? ` · consentimento em ${formatDate(customer.consentAt)}` : ""}
          </p>
        </PortalCard>
      </div>
    </div>
  );
}
