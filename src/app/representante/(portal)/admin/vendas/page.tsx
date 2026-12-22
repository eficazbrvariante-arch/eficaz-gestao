import Link from "next/link";
import { formatBRL, formatDateTime } from "@/lib/format";
import { listResellerSales } from "@/modules/reseller-portal/pdv-service";
import { PortalCard, PortalPageTitle } from "../../../portal-shell";
import { adminGate } from "../admin-gate";
import { CancelSaleButton } from "./cancel-sale-button";
import { EditSaleButton } from "./edit-sale-button";

const PAYMENT: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", DEBIT: "Débito", CREDIT: "Crédito" };

export default async function RepresentanteVendasPage() {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const sales = await listResellerSales(session.tenantId, session.resellerId);

  return (
    <div>
      <PortalPageTitle
        title="Histórico de vendas"
        description="Vendas feitas no PDV. Enquanto o caixa estiver aberto, dá para editar a forma de pagamento e os preços; venda de hoje também dá para cancelar."
      />
      <PortalCard>
        {sales.length === 0 ? (
          <p className="text-neutral-600">Nenhuma venda registrada ainda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 text-left text-neutral-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Venda</th>
                  <th className="py-2 pr-3 font-medium">Itens</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 pr-3 text-right font-medium">Repasse</th>
                  <th className="py-2 pr-3 text-right font-medium">Seu ganho</th>
                  <th className="py-2 text-right font-medium">Situação</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => (
                  <tr
                    key={s.id}
                    className={`border-b border-neutral-100 align-top last:border-0 ${s.status === "CANCELED" ? "text-neutral-400" : ""}`}
                  >
                    <td className="py-3 pr-3">
                      <p className="font-semibold">nº {s.number}</p>
                      <p className="text-xs text-neutral-500">
                        {formatDateTime(s.createdAt)} · {PAYMENT[s.paymentMethod] ?? s.paymentMethod}
                      </p>
                    </td>
                    <td className="max-w-xs py-3 pr-3 text-neutral-700">{s.items}</td>
                    <td className="py-3 pr-3 text-right font-semibold">
                      {formatBRL(s.total)}
                      {s.discountTotal > 0 && (
                        <span className="block text-xs font-normal text-neutral-500">
                          tabela {formatBRL(s.subtotal)} · desconto {formatBRL(s.discountTotal)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right">{formatBRL(s.transfer)}</td>
                    <td
                      className={`py-3 pr-3 text-right font-bold ${s.status === "CANCELED" ? "" : s.gain < 0 ? "text-red-700" : "text-green-700"}`}
                    >
                      {formatBRL(s.gain)}
                      {s.belowTransfer && (
                        <span className="block text-xs font-normal">
                          {s.total === 0 ? "brinde" : "prejuízo"}
                          {s.pinAuthorized ? " · autorizado com PIN" : ""}
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <Link
                        href={`/representante/admin/vendas/${s.id}`}
                        className="mb-1 inline-block rounded-lg border-2 border-green-600 px-2 py-1 text-xs font-semibold text-green-700 hover:bg-green-50"
                      >
                        Ver comprovante
                      </Link>
                      <div />
                      {s.status === "CANCELED" ? (
                        <span className="text-xs">Cancelada{s.cancelReason ? `: ${s.cancelReason}` : ""}</span>
                      ) : s.settled ? (
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">Acertada</span>
                      ) : s.closed ? (
                        <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-800">Caixa fechado</span>
                      ) : s.canEdit ? (
                        <div className="flex flex-wrap justify-end gap-1">
                          <EditSaleButton
                            saleId={s.id}
                            number={s.number}
                            paymentMethod={s.paymentMethod}
                            lines={s.lines}
                          />
                          {s.canCancel && <CancelSaleButton saleId={s.id} number={s.number} />}
                        </div>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Em aberto</span>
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
