import Link from "next/link";
import { redirect } from "next/navigation";
import { formatBRL, formatDate } from "@/lib/format";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { getPortalOverview } from "@/modules/reseller-portal/portal-service";
import { PortalCard } from "../portal-shell";

const PAYMENT: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", DEBIT: "Débito", CREDIT: "Crédito" };
const REQUEST_STATUS = {
  OPEN: { label: "Aguardando", className: "bg-amber-100 text-amber-800" },
  DONE: { label: "Atendido", className: "bg-emerald-100 text-emerald-800" },
  CANCELED: { label: "Cancelado", className: "bg-slate-100 text-slate-600" },
} as const;

export default async function RepresentantePainelPage() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  const data = await getPortalOverview(session.tenantId, session.resellerId);
  const units = data.displays.reduce((acc, d) => acc + d.units, 0);
  const value = data.displays.reduce((acc, d) => acc + d.value, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Olá, {session.name}</h1>
        <p className="text-sm text-slate-500">Seu expositor, os valores combinados e os acertos com a {session.tenantName}.</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Produtos no expositor" value={`${units} un.`} />
        <Stat label="Mercadoria em consignação" value={formatBRL(value)} hint="pelo valor combinado" />
        <Stat
          label="A pagar para a loja"
          value={formatBRL(data.pendingAmount)}
          tone={data.pendingAmount > 0 ? "warn" : "ok"}
        />
      </div>

      {data.displays.length === 0 ? (
        <PortalCard>
          <p className="text-sm text-slate-500">Nenhum expositor instalado no seu ponto ainda.</p>
        </PortalCard>
      ) : (
        data.displays.map((d) => (
          <PortalCard
            key={d.id}
            title={
              <span>
                Expositor {d.code}
                {d.location && <span className="font-normal text-slate-500"> · {d.location}</span>}
              </span>
            }
          >
            {d.items.length === 0 ? (
              <p className="text-sm text-slate-500">Expositor vazio no momento.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-200 text-left text-slate-500">
                    <tr>
                      <th className="py-2 pr-2 font-medium">Produto</th>
                      <th className="py-2 pr-2 text-right font-medium">Qtd.</th>
                      <th className="py-2 pr-2 text-right font-medium">Valor combinado</th>
                      <th className="py-2 pr-2 text-right font-medium">Sua comissão</th>
                      <th className="py-2 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((i) => (
                      <tr key={i.productId} className="border-b border-slate-100 last:border-0">
                        <td className="py-2 pr-2 text-slate-900">{i.name}</td>
                        <td className="py-2 pr-2 text-right text-slate-600">{i.quantity}</td>
                        <td className="py-2 pr-2 text-right text-slate-600">{formatBRL(i.unitPrice)}</td>
                        <td className="py-2 pr-2 text-right text-slate-600">{i.commissionLabel}</td>
                        <td className="py-2 text-right text-slate-900">{formatBRL(i.quantity * i.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-4 flex justify-between gap-2 text-sm">
              <span className="text-slate-500">
                {d.units} un. · {formatBRL(d.value)}
              </span>
              <Link
                href={`/representante/catalogo?expositor=${d.id}`}
                className="font-medium text-emerald-700 hover:underline"
              >
                Pedir reposição →
              </Link>
            </div>
          </PortalCard>
        ))
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PortalCard title="Acertos">
          {data.settlements.length === 0 ? (
            <p className="text-sm text-slate-500">Nenhum acerto ainda.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.settlements.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    {formatDate(s.createdAt)} · {s.displayCode} · {s.itemsSold} un. vendidas
                  </span>
                  <span className="text-right">
                    <span className="font-medium text-slate-900">{formatBRL(s.netAmount)}</span>{" "}
                    {s.paidAt ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">
                        Pago{s.paymentMethod ? ` · ${PAYMENT[s.paymentMethod] ?? ""}` : ""}
                      </span>
                    ) : (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">A pagar</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>

        <PortalCard title="Meus pedidos de reposição">
          {data.requests.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nenhum pedido ainda.{" "}
              <Link href="/representante/catalogo" className="text-emerald-700 hover:underline">
                Fazer um pedido
              </Link>
            </p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.requests.map((r) => (
                <li key={r.id}>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">{formatDate(r.createdAt)}</span>
                    <span className={`rounded px-2 py-0.5 text-xs ${REQUEST_STATUS[r.status].className}`}>
                      {REQUEST_STATUS[r.status].label}
                    </span>
                  </div>
                  <p className="text-slate-900">{r.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}</p>
                </li>
              ))}
            </ul>
          )}
        </PortalCard>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warn" | "ok" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm text-slate-500">{label}</p>
      <p
        className={`mt-2 text-2xl font-semibold ${tone === "warn" ? "text-amber-600" : tone === "ok" ? "text-emerald-600" : "text-slate-900"}`}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
