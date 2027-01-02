import type { ReactNode } from "react";
import { formatBRL, formatDateTime } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { getOpenBalance } from "@/modules/br-mobile/mobile-sales-service";
import { listMobileLosses, listMobileSettlements } from "@/modules/br-mobile/settlement-service";
import { listCashClosings, previewCashClosing } from "@/modules/reseller-portal/pdv-service";
import { closeMobileSalesAction } from "../actions";
import { AccountStatus } from "../../account-status";
import { ConfirmButton } from "../confirm-button";
import { PinGate } from "../../admin/pin-gate";
import { mobilePanelSession } from "../session";

/** Frase do acerto: quem paga quem, sem número negativo na tela. */
const dueText = (due: number) => (due > 0 ? "Você entrega à loja" : due < 0 ? "A loja te paga" : "Tudo certo com a loja");

export default async function MobileClosingPage() {
  const { session, hasPin } = await mobilePanelSession();
  if (!session) return <PinGate hasPin={hasPin} mobile />;
  const { tenantId, resellerId } = session;
  const [balance, preview, closings, settlements, losses] = await Promise.all([
    getOpenBalance(tenantId, resellerId),
    previewCashClosing(tenantId, resellerId),
    listCashClosings(tenantId, resellerId, 15),
    listMobileSettlements(tenantId, resellerId, 10),
    listMobileLosses(tenantId, resellerId, 20),
  ]);

  const openLosses = losses.filter((l) => !l.settled && l.charged > 0);
  const simple = balance.losses === 0 && balance.previous === 0;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Meu fechamento</h1>

      <section className="rounded-2xl border-2 border-brand bg-brand/10 p-5">
        <AccountStatus balance={balance.due} dark />
        <h2 className="mt-3 text-lg font-bold">{dueText(balance.due)}</h2>
        <p className="text-5xl font-black tabular-nums text-brand">{formatBRL(Math.abs(balance.due))}</p>
        <dl className="mt-4 space-y-2 border-t border-brand/30 pt-3">
          <Row label="Total vendido">{formatBRL(balance.cash + balance.machine)}</Row>
          <Row label="Já caiu na Eficaz BR (Pix e cartão)">{formatBRL(balance.machine)}</Row>
          <Row label="Dinheiro que está com você">{formatBRL(balance.cash)}</Row>
          <Row label="Menos o seu ganho">− {formatBRL(balance.gain)}</Row>
          {balance.losses > 0 && <Row label="Mais perdas cobradas de você">+ {formatBRL(balance.losses)}</Row>}
          {balance.previous !== 0 && (
            <Row label={balance.previous > 0 ? "Mais o que faltou no último acerto" : "Menos o que a loja ficou devendo"}>
              {balance.previous > 0 ? "+" : "−"} {formatBRL(Math.abs(balance.previous))}
            </Row>
          )}
        </dl>
        {openLosses.length > 0 && (
          <ul className="mt-3 text-sm text-text-secondary">
            {openLosses.map((l) => (
              <li key={l.id}>
                {l.label}: {l.quantity}x {l.name}, {formatBRL(l.charged)}
              </li>
            ))}
          </ul>
        )}
        {simple && balance.due < 0 && <p className="mt-3 text-sm">Seu ganho é maior que o dinheiro que está com você. A diferença a loja te paga.</p>}
      </section>

      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <div>
          <h2 className="text-lg font-bold">Fechar minhas vendas</h2>
          <p className="text-sm text-text-secondary">
            {preview.salesCount === 0
              ? "Nenhuma venda para fechar agora."
              : `${preview.salesCount === 1 ? "1 venda" : `${preview.salesCount} vendas`} desde o último fechamento.`}
          </p>
        </div>
        {preview.salesCount > 0 && (
          <>
            <dl className="space-y-2">
              <Row label="Vendido">{formatBRL(preview.total)}</Row>
              <Row label="Dinheiro">{formatBRL(preview.cashTotal)}</Row>
              <Row label="Pix">{formatBRL(preview.pixTotal)}</Row>
              <Row label="Débito">{formatBRL(preview.debitTotal)}</Row>
              <Row label="Crédito">{formatBRL(preview.creditTotal)}</Row>
              <Row label="Seu ganho" highlight>
                {formatBRL(preview.gainTotal)}
              </Row>
            </dl>
            <ConfirmButton
              tone="brand"
              label="Fechar minhas vendas"
              question="Depois de fechar, estas vendas não podem mais ser canceladas por você. O acerto com a loja continua aberto."
              confirmLabel="Sim, fechar agora"
              action={closeMobileSalesAction}
            />
          </>
        )}
      </section>

      {settlements.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-bold">Acertos com a loja</h2>
          <ul className="space-y-3">
            {settlements.filter((s) => !s.undone).map((s) => (
              <li key={s.id} className="rounded-2xl border border-border bg-surface p-4">
                <p className="text-sm text-text-secondary">{formatDateTime(s.createdAt)}</p>
                <p className="text-lg font-bold">
                  {s.paid === 0 ? "Conta zerada" : s.paid > 0 ? `Você entregou ${formatBRL(s.paid)}` : `A loja te pagou ${formatBRL(-s.paid)}`}
                </p>
                {s.rest !== 0 && (
                  <p className="text-sm">
                    {s.rest > 0 ? "Faltou entregar" : "A loja ficou devendo"} {formatBRL(Math.abs(s.rest))}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {closings.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-bold">Fechamentos anteriores</h2>
          <ul className="space-y-3">
            {closings.map((c) => (
              <li key={c.id} className="rounded-2xl border border-border bg-surface p-4">
                <p className="mb-2 text-sm text-text-secondary">{formatDateTime(c.createdAt)}</p>
                <dl className="space-y-1">
                  <Row label={c.salesCount === 1 ? "1 venda" : `${c.salesCount} vendas`}>{formatBRL(c.total)}</Row>
                  <Row label="Seu ganho" highlight>
                    {formatBRL(c.gainTotal)}
                  </Row>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Row({ label, highlight, children }: { label: string; highlight?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd className={clsx("shrink-0 whitespace-nowrap text-lg font-bold tabular-nums", highlight && "text-brand")}>{children}</dd>
    </div>
  );
}
