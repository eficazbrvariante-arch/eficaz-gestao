import Link from "next/link";
import { Cake, ChevronRight, MessageCircle } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { formatBRL, formatDate } from "@/lib/format";
import { formatCustomerPhone } from "@/lib/validations/display";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { listResellerCustomers, type CustomerFilter } from "@/modules/reseller-portal/customer-service";
import { requireMobileSession } from "../session";

const FILTERS: { value: CustomerFilter; label: string; empty: string }[] = [
  { value: "ranking", label: "Quem mais compra", empty: "Nenhum cliente ainda. Depois de cada venda, toque em Cadastrar cliente." },
  { value: "aniversariantes", label: "Aniversário hoje", empty: "Nenhum aniversário hoje." },
  { value: "inativos30", label: "30 dias sem comprar", empty: "Nenhum cliente há 30 dias sem comprar." },
  { value: "inativos60", label: "60 dias", empty: "Nenhum cliente há 60 dias sem comprar." },
  { value: "inativos90", label: "90 dias", empty: "Nenhum cliente há 90 dias sem comprar." },
];

export default async function MobileCustomersPage({ searchParams }: { searchParams: Promise<{ filtro?: string | string[] }> }) {
  const { tenantId, resellerId } = await requireMobileSession();
  const { filtro } = await searchParams;
  const filter = FILTERS.find((f) => f.value === filtro) ?? FILTERS[0];
  const customers = await listResellerCustomers(tenantId, resellerId, filter.value);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Meus clientes</h1>
        <p className="text-text-secondary">Só você vê o nome e o telefone deles.</p>
      </div>
      <nav aria-label="Filtrar clientes" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "ranking" ? "/representante/mobile/clientes" : `/representante/mobile/clientes?filtro=${f.value}`}
            aria-current={f === filter ? "true" : undefined}
            className={clsx(
              "flex min-h-11 items-center rounded-full px-4 text-sm font-semibold",
              f === filter ? "bg-brand text-brand-contrast" : "border border-border bg-surface"
            )}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {customers.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-5 text-text-secondary">{filter.empty}</p>
      ) : (
        <ul className="space-y-3">
          {customers.map((c) => (
            <li key={c.id} className="rounded-2xl border border-border bg-surface">
              <Link href={`/representante/mobile/clientes/${c.id}`} className="flex items-center gap-3 rounded-2xl p-4 hover:bg-surface-hover">
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold leading-tight">{c.name}</span>
                  <span className="block text-sm text-text-secondary">{formatCustomerPhone(c.phone)}</span>
                  <span className="block">
                    {c.purchases === 1 ? "1 compra" : `${c.purchases} compras`} · <strong>{formatBRL(c.totalSpent)}</strong>
                  </span>
                  <span className="block text-sm text-text-secondary">
                    {c.lastPurchaseAt ? `Última em ${formatDate(c.lastPurchaseAt)}` : "Nenhuma compra"}
                    {c.everyDays ? ` · compra a cada ${c.everyDays === 1 ? "1 dia" : `${c.everyDays} dias`}` : ""}
                  </span>
                  {c.birthDay && c.birthMonth && (
                    <span className="flex items-center gap-1 text-sm text-text-secondary">
                      <Cake aria-hidden="true" className="h-4 w-4" />
                      Aniversário {String(c.birthDay).padStart(2, "0")}/{String(c.birthMonth).padStart(2, "0")}
                    </span>
                  )}
                </span>
                <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0 text-text-secondary" />
              </Link>
              {c.acceptsWhatsapp && (
                <a
                  href={buildWhatsappLink(`55${c.phone}`, `Olá, ${c.name.split(" ")[0]}! `)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mx-4 mb-4 flex min-h-12 items-center justify-center gap-2 rounded-xl border border-brand font-semibold"
                >
                  <MessageCircle aria-hidden="true" className="h-5 w-5 text-brand" />
                  WhatsApp
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
