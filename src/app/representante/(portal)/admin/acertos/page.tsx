import { formatBRL, formatDate } from "@/lib/format";
import { getResellerAdminOverview } from "@/modules/reseller-portal/pdv-service";
import { PortalCard, PortalPageTitle, PortalStat } from "../../../portal-shell";
import { adminGate } from "../admin-gate";

const PAYMENT: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", DEBIT: "Débito", CREDIT: "Crédito", STORE_CREDIT: "Saldo que você tinha" };

export default async function RepresentanteAcertosPage() {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const data = await getResellerAdminOverview(session.tenantId, session.resellerId);

  return (
    <div className="space-y-6">
      <PortalPageTitle
        title="Acertos"
        description="Na visita, a Eficaz BR confere o expositor e faz o acerto das vendas. O repasse só fica quitado quando o pagamento do acerto é confirmado."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <PortalStat
          label="Vendas aguardando acerto"
          value={formatBRL(data.pending.unsettledTransfer)}
          hint={`repasse de ${data.pending.unsettledSales} venda(s)`}
        />
        <PortalStat label="Acertos a pagar" value={formatBRL(data.pending.settledUnpaid)} />
        <PortalStat
          label="Total a repassar"
          value={formatBRL(data.pending.total)}
          hint={data.pending.credit > 0 ? `A Eficaz BR te deve ${formatBRL(data.pending.credit)} de comissão` : undefined}
          tone={data.pending.total > 0 ? "warn" : "default"}
        />
      </div>

      <PortalCard title="Histórico de acertos">
        {data.settlements.length === 0 ? (
          <p className="text-neutral-600">Nenhum acerto ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 text-left text-neutral-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Data</th>
                  <th className="py-2 pr-3 text-right font-medium">Un.</th>
                  <th className="py-2 pr-3 text-right font-medium">Vendido</th>
                  <th className="py-2 pr-3 text-right font-medium">Seu ganho</th>
                  <th className="py-2 pr-3 text-right font-medium">Repasse</th>
                  <th className="py-2 text-right font-medium">Situação</th>
                </tr>
              </thead>
              <tbody>
                {data.settlements.map((s) => (
                  <tr key={s.id} className="border-b border-neutral-100 last:border-0">
                    <td className="py-3 pr-3">
                      {formatDate(s.createdAt)}
                    </td>
                    <td className="py-3 pr-3 text-right">
                      {s.itemsSold}
                      {s.unregisteredItems > 0 && (
                        <span className="block text-xs text-amber-700">
                          {s.unregisteredItems} sem registro (cobrado pelo preço de venda)
                        </span>
                      )}
                      {s.returnedItems > 0 && (
                        <span className="block text-xs text-neutral-500">{s.returnedItems} devolvida(s) à loja</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right">{formatBRL(s.grossAmount)}</td>
                    <td className="py-3 pr-3 text-right font-bold text-green-700">{formatBRL(s.gain)}</td>
                    <td className="py-3 pr-3 text-right font-semibold">
                      {formatBRL(s.netAmount)}
                      {s.lossesCharged > 0 && (
                        <span className="block text-xs font-normal text-red-700">
                          inclui {formatBRL(s.lossesCharged)} de perdas
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {s.paidAt ? (
                        <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                          Pago{s.paymentMethod ? ` · ${PAYMENT[s.paymentMethod] ?? s.paymentMethod}` : ""} ·{" "}
                          {formatDate(s.paidAt)}
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                          A pagar
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-neutral-500">
          “Sem registro”: produto que faltou na contagem do expositor sem venda lançada no PDV — entra no acerto pelo
          valor de repasse.
        </p>
      </PortalCard>
    </div>
  );
}
