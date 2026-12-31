import type { ReactNode } from "react";
import { HandCoins } from "lucide-react";
import { formatBRL } from "@/lib/format";
import type { DisplayBalance } from "@/modules/displays/financial";

function Row({ label, value, className }: { label: ReactNode; value: string; className?: string }) {
  return (
    <div className={`flex justify-between gap-3 ${className ?? "text-text-secondary"}`}>
      <dt>{label}</dt>
      <dd className="shrink-0 font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * Quanto o expositor tem que pagar para a Eficaz BR. É o saldo de agora: não
 * muda com o período escolhido no quadro de vendas.
 */
export function BalancePanel({
  balance,
  pendingSales,
  sold,
  commission,
  children,
}: {
  balance: DisplayBalance;
  pendingSales: number;
  /** Total vendido e comissão das vendas sem acerto. */
  sold: number;
  commission: number;
  /** Formulário de recebimento. */
  children?: ReactNode;
}) {
  const { balance: total, openTransfer, card, credit, pendingSettlements, overdueAmount } = balance;
  const owes = total > 0;
  const hasDetail = openTransfer > 0 || card > 0 || pendingSettlements > 0 || credit > 0;
  return (
    <section
      aria-label="Saldo com a Eficaz BR"
      className={`scroll-mt-20 rounded-xl border-2 bg-surface-elevated p-4 ${owes ? "border-warning" : "border-border"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <HandCoins aria-hidden="true" className={`h-6 w-6 shrink-0 ${owes ? "text-warning" : "text-brand"}`} />
          {total < 0 ? "Eficaz BR deve ao expositor" : "Deve para a Eficaz BR"}
        </h3>
        <p className="text-3xl font-bold tabular-nums text-foreground">{formatBRL(Math.abs(total))}</p>
      </div>
      {hasDetail ? (
        <dl className="mt-3 space-y-1 border-t border-border pt-3 text-sm">
          {pendingSales > 0 && (
            <>
              <Row label={`Vendido em ${pendingSales} ${pendingSales === 1 ? "venda" : "vendas"} sem acerto`} value={formatBRL(sold)} />
              <Row label="Comissão dele" value={`− ${formatBRL(commission)}`} />
              <Row label="Parte da Eficaz BR" value={formatBRL(openTransfer)} className="border-t border-border pt-1 font-medium text-foreground" />
            </>
          )}
          {pendingSettlements > 0 && (
            <Row label="Acertos feitos e ainda não pagos" value={`${pendingSales > 0 ? "+ " : ""}${formatBRL(pendingSettlements)}`} />
          )}
          {card > 0 && <Row label="Cartão que já caiu na máquina da Eficaz BR" value={`− ${formatBRL(card)}`} />}
          {credit > 0 && (
            <Row label="Ele já entregou a mais (comissão a pagar)" value={`− ${formatBRL(credit)}`} />
          )}
          {overdueAmount > 0 && (
            <Row label="Dos acertos, já venceu" value={formatBRL(overdueAmount)} className="font-medium text-danger" />
          )}
        </dl>
      ) : (
        <p className="mt-1 text-sm text-text-secondary">Nada a pagar agora.</p>
      )}
      {children}
    </section>
  );
}
