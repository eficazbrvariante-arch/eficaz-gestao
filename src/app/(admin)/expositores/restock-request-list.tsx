"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { setRestockStatusAction } from "./actions";

export type RestockRequestView = {
  id: string;
  createdAt: Date;
  status: "OPEN" | "PARTIAL" | "DONE" | "CANCELED";
  notes: string | null;
  reseller: { id: string; name: string };
  display: { id: string; code: string } | null;
  handledAt: Date | null;
  handledBy: string | null;
  items: {
    productId: string;
    name: string;
    quantity: number;
    fulfilledQuantity: number;
    unitPrice: number;
    stockQty: number;
  }[];
};

const STATUS = {
  OPEN: { label: "Aguardando", variant: "warning" },
  PARTIAL: { label: "Parcial", variant: "info" },
  DONE: { label: "Atendido", variant: "success" },
  CANCELED: { label: "Cancelado", variant: "neutral" },
} as const;

export function RestockRequestList({
  requests,
  showReseller = true,
}: {
  requests: RestockRequestView[];
  showReseller?: boolean;
}) {
  if (requests.length === 0) {
    return <p className="text-sm text-text-secondary">Nenhum pedido de reposição.</p>;
  }
  return (
    <ul className="space-y-3">
      {requests.map((r) => (
        <RestockRequestCard key={r.id} request={r} showReseller={showReseller} />
      ))}
    </ul>
  );
}

function RestockRequestCard({ request: r, showReseller }: { request: RestockRequestView; showReseller: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const total = r.items.reduce((acc, i) => acc + i.quantity * i.unitPrice, 0);

  function handle(status: "DONE" | "CANCELED") {
    setError(undefined);
    startTransition(async () => {
      const result = await setRestockStatusAction(r.id, status);
      if (result.error) setError(result.error);
      router.refresh();
    });
  }

  return (
    <li className="rounded-xl border border-border bg-surface-elevated p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          {showReseller && (
            <Link href={`/expositores/revendedores/${r.reseller.id}`} className="font-medium text-foreground hover:underline">
              {r.reseller.name}
            </Link>
          )}
          {r.display && (
            <Link href={`/expositores/${r.display.id}`} className="ml-2 text-brand hover:underline">
              {r.display.code}
            </Link>
          )}
          <span className="ml-2 text-xs text-text-secondary">{formatDateTime(r.createdAt)}</span>
        </div>
        <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
      </div>
      <ul className="mb-2 space-y-0.5">
        {r.items.map((i) => (
          <li key={i.productId} className="flex justify-between gap-2">
            <span className="text-text-secondary">
              {i.quantity}x {i.name}
              {i.fulfilledQuantity > 0 && (
                <span className={i.fulfilledQuantity >= i.quantity ? "ml-1 text-xs text-success" : "ml-1 text-xs text-info"}>
                  ({i.fulfilledQuantity >= i.quantity ? "carregado" : `${i.fulfilledQuantity} carregado(s)`})
                </span>
              )}
              {(r.status === "OPEN" || r.status === "PARTIAL") && i.stockQty < i.quantity - i.fulfilledQuantity && (
                <span className="ml-1 text-xs text-danger">(loja tem {i.stockQty})</span>
              )}
            </span>
            <span className="text-text-secondary">{formatBRL(i.quantity * i.unitPrice)}</span>
          </li>
        ))}
      </ul>
      {r.notes && <p className="mb-2 text-xs italic text-text-secondary">“{r.notes}”</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-secondary">Total no preço combinado: {formatBRL(total)}</span>
        {r.status === "OPEN" || r.status === "PARTIAL" ? (
          <span className="flex gap-3">
            {r.display && (
              <Link
                href={`/expositores/${r.display.id}?pedido=${r.id}`}
                className="text-sm font-medium text-brand hover:underline"
              >
                Fazer a carga
              </Link>
            )}
            <button
              type="button"
              disabled={isPending}
              onClick={() => handle("DONE")}
              className="text-sm font-medium text-success hover:underline disabled:opacity-50"
            >
              {r.status === "PARTIAL" ? "Encerrar como atendido" : "Marcar atendido"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => handle("CANCELED")}
              className="text-sm text-text-secondary hover:underline disabled:opacity-50"
            >
              Cancelar
            </button>
          </span>
        ) : (
          r.handledAt && (
            <span className="text-xs text-text-secondary">
              {formatDateTime(r.handledAt)}
              {r.handledBy ? ` · ${r.handledBy}` : ""}
            </span>
          )
        )}
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </li>
  );
}
