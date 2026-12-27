"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import type { StoreClosing } from "@/modules/reseller-portal/closing-review";
import { setCashClosingReviewedAction } from "./actions";
import { PAYMENT_LABELS } from "./labels";

/**
 * Cópia, para a loja, dos fechamentos de caixa feitos no portal do
 * representante: quanto entrou em cada meio de pagamento e as vendas do
 * período. Débito + crédito aparecem juntos como "cartão", que cai na
 * máquina da Eficaz BR.
 */
export function CashClosingList({
  closings,
  showReseller = true,
  emptyText = "Nenhum fechamento de caixa ainda.",
}: {
  closings: StoreClosing[];
  showReseller?: boolean;
  emptyText?: string;
}) {
  if (closings.length === 0) return <p className="text-sm text-text-secondary">{emptyText}</p>;
  return (
    <ul className="space-y-4">
      {closings.map((c) => (
        <CashClosingCard key={c.id} closing={c} showReseller={showReseller} />
      ))}
    </ul>
  );
}

function CashClosingCard({ closing: c, showReseller }: { closing: StoreClosing; showReseller: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const card = c.debitTotal + c.creditTotal;

  function toggleReviewed(reviewed: boolean) {
    setError(undefined);
    startTransition(async () => {
      const result = await setCashClosingReviewedAction(c.id, reviewed);
      if (result.error) setError(result.error);
      router.refresh();
    });
  }

  const methods = [
    { label: "Pix", value: c.pixTotal },
    { label: "Dinheiro", value: c.cashTotal },
    { label: "Débito", value: c.debitTotal },
    { label: "Crédito", value: c.creditTotal },
  ];

  return (
    <li
      className={`rounded-xl border p-4 text-sm ${c.reviewedAt ? "border-border bg-surface-elevated" : "border-amber-400/70 bg-warning/5"}`}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          {showReseller && (
            <Link
              href={`/expositores/revendedores/${c.resellerId}`}
              className="mr-2 font-semibold text-foreground hover:underline"
            >
              {c.resellerName}
            </Link>
          )}
          <span className="text-text-secondary">
            {formatDateTime(c.periodStart)} até {formatDateTime(c.createdAt)}
          </span>
        </div>
        {c.reviewedAt ? (
          <Badge variant="success">Conferido</Badge>
        ) : (
          <Badge variant="warning">Novo · conferir</Badge>
        )}
      </div>

      <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        {methods.map((m) => (
          <div key={m.label} className="rounded-lg border border-border bg-surface p-2">
            <p className="text-xs text-text-secondary">{m.label}</p>
            <p className="font-semibold text-foreground">{formatBRL(m.value)}</p>
          </div>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-text-secondary">
        <span>
          Total vendido: <strong className="text-foreground">{formatBRL(c.total)}</strong>
        </span>
        <span>
          Cartão (máquina Eficaz BR): <strong className="text-foreground">{formatBRL(card)}</strong>
        </span>
        <span>
          {c.salesCount} {c.salesCount === 1 ? "venda" : "vendas"} · {c.itemsSold} un.
        </span>
        <span>Repasse à loja: {formatBRL(c.transferTotal)}</span>
        <span>Ganho do representante: {formatBRL(c.gainTotal)}</span>
      </div>

      {open && (
        <div className="mb-3 overflow-x-auto rounded-md border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-hover text-xs text-text-secondary">
              <tr>
                <th className="px-3 py-2">Venda</th>
                <th className="px-3 py-2">Hora</th>
                <th className="px-3 py-2">Itens</th>
                <th className="px-3 py-2">Pagamento</th>
                <th className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {c.sales.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap px-3 py-2 text-text-secondary">
                    Nº {s.number} · {s.displayCode}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-text-secondary">{formatDateTime(s.createdAt)}</td>
                  <td className="px-3 py-2 text-text-secondary">
                    {s.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{PAYMENT_LABELS[s.paymentMethod] ?? s.paymentMethod}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-medium text-foreground">
                    {formatBRL(s.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="text-sm font-medium text-brand hover:underline"
        >
          {open ? "Esconder vendas" : `Ver as ${c.salesCount} vendas`}
        </button>
        {c.reviewedAt ? (
          <span className="flex items-center gap-3 text-xs text-text-secondary">
            Conferido em {formatDateTime(c.reviewedAt)}
            {c.reviewedByName ? ` · ${c.reviewedByName}` : ""}
            <button
              type="button"
              disabled={isPending}
              onClick={() => toggleReviewed(false)}
              className="hover:underline disabled:opacity-50"
            >
              Desfazer
            </button>
          </span>
        ) : (
          <button
            type="button"
            disabled={isPending}
            onClick={() => toggleReviewed(true)}
            className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
          >
            {isPending ? "Salvando..." : "Marcar como conferido"}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </li>
  );
}
