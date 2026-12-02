import { formatBRL, formatDateTime } from "@/lib/format";
import { listCashClosings, previewCashClosing } from "@/modules/reseller-portal/pdv-service";
import { PortalCard, PortalPageTitle } from "../../../portal-shell";
import { adminGate } from "../admin-gate";
import { CloseCashButton } from "./close-cash-button";

type Summary = {
  salesCount: number;
  itemsSold: number;
  total: number;
  transferTotal: number;
  gainTotal: number;
  cashTotal: number;
  pixTotal: number;
  debitTotal: number;
  creditTotal: number;
};

function Row({ label, value, strong, gain }: { label: string; value: string; strong?: boolean; gain?: boolean }) {
  return (
    <div className={`flex justify-between py-1.5 ${strong ? "text-base font-bold" : "text-sm"}`}>
      <span className="text-neutral-600">{label}</span>
      <span className={gain ? "font-bold text-green-700" : "text-neutral-900"}>{value}</span>
    </div>
  );
}

function SummaryBlock({ s }: { s: Summary }) {
  return (
    <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
      <div className="divide-y divide-neutral-100">
        <Row label="Vendas" value={String(s.salesCount)} />
        <Row label="Produtos vendidos" value={`${s.itemsSold} un.`} />
        <Row label="Total vendido" value={formatBRL(s.total)} strong />
        <Row label="Repasse à Eficaz BR" value={formatBRL(s.transferTotal)} />
        <Row label="Seu ganho bruto" value={formatBRL(s.gainTotal)} gain strong />
      </div>
      <div className="divide-y divide-neutral-100">
        <Row label="Pix" value={formatBRL(s.pixTotal)} />
        <Row label="Dinheiro" value={formatBRL(s.cashTotal)} />
        <Row label="Débito" value={formatBRL(s.debitTotal)} />
        <Row label="Crédito" value={formatBRL(s.creditTotal)} />
      </div>
    </div>
  );
}

export default async function RepresentanteFechamentoPage() {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const [preview, closings] = await Promise.all([
    previewCashClosing(session.tenantId, session.resellerId),
    listCashClosings(session.tenantId, session.resellerId),
  ]);

  return (
    <div className="space-y-6">
      <PortalPageTitle
        title="Fechamento de caixa"
        description="Resumo das vendas desde o último fechamento. Fechar o caixa não paga o repasse: ele continua pendente até o acerto com a Eficaz BR."
      />

      <PortalCard
        title="Caixa atual"
        actions={
          preview.periodStart && (
            <span className="text-sm text-neutral-500">desde {formatDateTime(preview.periodStart)}</span>
          )
        }
      >
        {preview.salesCount === 0 ? (
          <p className="text-neutral-600">Nenhuma venda desde o último fechamento.</p>
        ) : (
          <>
            <SummaryBlock s={preview} />
            <div className="mt-5 border-t border-neutral-200 pt-4">
              <CloseCashButton total={formatBRL(preview.total)} />
            </div>
          </>
        )}
      </PortalCard>

      <PortalCard title="Fechamentos anteriores">
        {closings.length === 0 ? (
          <p className="text-neutral-600">Nenhum fechamento ainda.</p>
        ) : (
          <ul className="space-y-4">
            {closings.map((c) => (
              <li key={c.id} className="rounded-xl border border-neutral-200 p-4">
                <p className="mb-2 text-sm font-semibold text-neutral-700">
                  {formatDateTime(c.periodStart)} até {formatDateTime(c.createdAt)}
                </p>
                <SummaryBlock s={c} />
              </li>
            ))}
          </ul>
        )}
      </PortalCard>
    </div>
  );
}
