import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { formatCustomerPhone } from "@/lib/validations/display";
import { getResellerCustomer } from "@/modules/reseller-portal/customer-service";
import { deleteMobileCustomerAction } from "../../actions";
import { ConfirmButton } from "../../confirm-button";
import { CustomerForm } from "../../customer-form";
import { requireMobileSession } from "../../session";

export default async function MobileCustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { tenantId, resellerId } = await requireMobileSession();
  const { id } = await params;
  const customer = await getResellerCustomer(tenantId, resellerId, id);
  if (!customer) notFound();

  const stats = [
    ["Compras", String(customer.purchases)],
    ["Total comprado", formatBRL(customer.totalSpent)],
    ["Média por compra", formatBRL(customer.averageTicket)],
    ["Última compra", customer.lastPurchaseAt ? formatDate(customer.lastPurchaseAt) : "Nenhuma"],
  ];

  return (
    <div className="space-y-5">
      <Link href="/representante/mobile/clientes" className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 font-semibold">
        <ArrowLeft aria-hidden="true" className="h-5 w-5" />
        Meus clientes
      </Link>
      <div>
        <h1 className="text-2xl font-bold">{customer.name}</h1>
        <p className="text-text-secondary">
          {formatCustomerPhone(customer.phone)}
          {customer.instagram ? ` · @${customer.instagram}` : ""}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-border bg-surface p-4">
            <dt className="text-sm text-text-secondary">{label}</dt>
            <dd className="text-xl font-black tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-3">
        <h2 className="text-lg font-bold">Compras</h2>
        {customer.sales.length === 0 && <p className="rounded-2xl border border-border bg-surface p-4 text-text-secondary">Nenhuma compra ainda.</p>}
        <ul className="space-y-3">
          {customer.sales.map((s) => (
            <li key={s.id}>
              <Link href={`/representante/mobile/vendas/${s.id}`} className="block rounded-2xl border border-border bg-surface p-4 hover:bg-surface-hover">
                <span className="block text-sm text-text-secondary">
                  {formatDateTime(s.createdAt)} · nº {s.number}
                </span>
                <span className="block font-bold leading-tight">{s.items}</span>
                <span className="block">{formatBRL(s.total)}</span>
                {s.status === "CANCELED" && <span className="font-bold text-danger">Cancelada</span>}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
        <h2 className="text-lg font-bold">Dados do cliente</h2>
        <CustomerForm
          customerId={customer.id}
          submitLabel="Salvar"
          initial={{
            name: customer.name,
            phone: formatCustomerPhone(customer.phone),
            birthDay: customer.birthDay,
            birthMonth: customer.birthMonth,
            instagram: customer.instagram,
            acceptsWhatsapp: customer.acceptsWhatsapp,
            acceptsPromotions: customer.acceptsPromotions,
          }}
        />
        <p className="text-sm text-text-secondary">
          Cadastrado em {formatDate(customer.createdAt)}
          {customer.consentAt ? `. Autorizou em ${formatDate(customer.consentAt)}.` : "."}
        </p>
      </section>
      <ConfirmButton
        label="Excluir cliente"
        question="O nome e o telefone são apagados e não voltam. As vendas continuam no seu histórico, sem o nome."
        confirmLabel="Excluir de vez"
        action={deleteMobileCustomerAction.bind(null, customer.id)}
      />
    </div>
  );
}
