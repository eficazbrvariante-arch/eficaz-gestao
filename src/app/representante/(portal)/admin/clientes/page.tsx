import Link from "next/link";
import { Cake, MessageCircle } from "lucide-react";
import { formatBRL, formatDate } from "@/lib/format";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { formatCustomerPhone } from "@/lib/validations/display";
import { listResellerCustomers, type CustomerFilter } from "@/modules/reseller-portal/customer-service";
import { PortalCard, PortalPageTitle } from "../../../portal-shell";
import { adminGate } from "../admin-gate";

const FILTERS: { value: CustomerFilter; label: string }[] = [
  { value: "ranking", label: "Ranking" },
  { value: "aniversariantes", label: "Aniversariantes de hoje" },
  { value: "inativos30", label: "Sem comprar há 30 dias" },
  { value: "inativos60", label: "60 dias" },
  { value: "inativos90", label: "90 dias" },
];

const EMPTY: Record<CustomerFilter, string> = {
  ranking: "Nenhum cliente cadastrado ainda. Cadastre pelo PDV, no campo “Informar cliente”.",
  aniversariantes: "Nenhum aniversariante hoje.",
  inativos30: "Nenhum cliente sem comprar há 30 dias.",
  inativos60: "Nenhum cliente sem comprar há 60 dias.",
  inativos90: "Nenhum cliente sem comprar há 90 dias.",
};

export default async function RepresentanteClientesPage({
  searchParams,
}: {
  searchParams: Promise<{ filtro?: string }>;
}) {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const { filtro } = await searchParams;
  const filter = FILTERS.some((f) => f.value === filtro) ? (filtro as CustomerFilter) : "ranking";
  const customers = await listResellerCustomers(session.tenantId, session.resellerId, filter);

  return (
    <div>
      <PortalPageTitle
        title="Clientes"
        description="Quem comprou com você: total, frequência e última compra. Só você vê estes dados."
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={f.value === "ranking" ? "/representante/admin/clientes" : `/representante/admin/clientes?filtro=${f.value}`}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              filter === f.value ? "bg-green-600 text-white" : "bg-white text-neutral-700 ring-1 ring-neutral-200"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <PortalCard>
        {customers.length === 0 ? (
          <p className="text-neutral-600">{EMPTY[filter]}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 text-left text-neutral-500">
                <tr>
                  {filter === "ranking" && <th className="py-2 pr-3 font-medium">#</th>}
                  <th className="py-2 pr-3 font-medium">Cliente</th>
                  <th className="py-2 pr-3 text-right font-medium">Compras</th>
                  <th className="py-2 pr-3 text-right font-medium">Total comprado</th>
                  <th className="py-2 pr-3 font-medium">Frequência</th>
                  <th className="py-2 pr-3 font-medium">Última compra</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {customers.map((c, index) => (
                  <tr key={c.id} className="border-b border-neutral-100 align-top last:border-0">
                    {filter === "ranking" && <td className="py-3 pr-3 font-bold text-neutral-500">{index + 1}º</td>}
                    <td className="py-3 pr-3">
                      <Link href={`/representante/admin/clientes/${c.id}`} className="font-semibold text-green-700 hover:underline">
                        {c.name}
                      </Link>
                      <p className="text-xs text-neutral-500">
                        {formatCustomerPhone(c.phone)}
                        {c.birthDay && c.birthMonth ? (
                          <span className="ml-2 inline-flex items-center gap-1">
                            <Cake className="h-3 w-3" />
                            {String(c.birthDay).padStart(2, "0")}/{String(c.birthMonth).padStart(2, "0")}
                          </span>
                        ) : null}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-right">{c.purchases}</td>
                    <td className="py-3 pr-3 text-right font-semibold">{formatBRL(c.totalSpent)}</td>
                    <td className="py-3 pr-3 text-neutral-700">
                      {c.everyDays ? `a cada ${c.everyDays} dia${c.everyDays > 1 ? "s" : ""}` : c.purchases === 1 ? "1 compra" : "—"}
                    </td>
                    <td className="py-3 pr-3 text-neutral-700">
                      {c.lastPurchaseAt ? (
                        <>
                          {formatDate(c.lastPurchaseAt)}
                          <span className="block text-xs text-neutral-500">
                            {c.daysSinceLast === 0 ? "hoje" : `há ${c.daysSinceLast} dia${c.daysSinceLast === 1 ? "" : "s"}`}
                          </span>
                        </>
                      ) : (
                        "nunca comprou"
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {c.acceptsWhatsapp && (
                        <a
                          href={buildWhatsappLink(`55${c.phone}`, `Olá, ${c.name.split(" ")[0]}! `)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-green-600 px-2 py-1 text-xs font-medium text-green-700"
                        >
                          <MessageCircle className="h-3 w-3" />
                          WhatsApp
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PortalCard>
    </div>
  );
}
