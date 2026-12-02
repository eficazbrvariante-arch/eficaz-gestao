"use client";

import { CheckCircle2, Printer } from "lucide-react";
import { formatBRL, formatDateTime } from "@/lib/format";
import type { ResellerReceipt } from "@/modules/reseller-portal/pdv-service";

const PAYMENT: Record<string, string> = { CASH: "Dinheiro", PIX: "Pix", DEBIT: "Débito", CREDIT: "Crédito" };

/** Comprovante da venda — só o que o cliente vê: itens, total e pagamento. */
export function SaleReceipt({ receipt, onNewSale }: { receipt: ResellerReceipt; onNewSale?: () => void }) {
  return (
    <div className="mx-auto max-w-md">
      {onNewSale && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-green-600 p-4 text-white print:hidden">
          <CheckCircle2 className="h-8 w-8 shrink-0" />
          <div>
            <p className="text-lg font-bold">Venda registrada!</p>
            <p className="text-sm text-white/90">O estoque do expositor já foi atualizado.</p>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-neutral-200 bg-white p-6 font-mono text-sm shadow-sm print:border-0 print:p-0 print:shadow-none">
        <div className="mb-3 text-center">
          <p className="font-sans text-lg font-black italic">
            <span className="text-green-600">E</span>FICAZ <span className="text-green-600">BR</span>
          </p>
          <p className="font-sans font-semibold">{receipt.resellerName}</p>
          <p className="text-xs text-neutral-500">Comprovante de venda — não é documento fiscal</p>
        </div>
        <div className="mb-3 flex justify-between border-y border-dashed border-neutral-300 py-2 text-xs">
          <span>Venda nº {receipt.number}</span>
          <span>{formatDateTime(receipt.createdAt)}</span>
        </div>
        {receipt.status === "CANCELED" && (
          <p className="mb-2 text-center font-sans font-bold text-red-600">VENDA CANCELADA</p>
        )}
        <ul className="mb-3 space-y-1">
          {receipt.items.map((item, index) => (
            <li key={index}>
              <p>{item.name}</p>
              <p className="flex justify-between text-neutral-600">
                <span>
                  {item.quantity} × {formatBRL(item.unitPrice)}
                </span>
                <span className="text-neutral-900">{formatBRL(item.total)}</span>
              </p>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-dashed border-neutral-300 pt-2 text-base font-bold">
          <span>TOTAL</span>
          <span>{formatBRL(receipt.total)}</span>
        </div>
        <p className="mt-1 flex justify-between">
          <span>Pagamento</span>
          <span>{PAYMENT[receipt.paymentMethod] ?? receipt.paymentMethod}</span>
        </p>
        <p className="mt-4 text-center text-xs text-neutral-500">Expositor {receipt.displayCode} · Obrigado pela compra!</p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 print:hidden">
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center justify-center gap-2 rounded-xl border-2 border-green-600 bg-white px-4 py-3 font-semibold text-green-700"
        >
          <Printer className="h-5 w-5" />
          Imprimir
        </button>
        {onNewSale && (
          <button
            type="button"
            onClick={onNewSale}
            autoFocus
            className="rounded-xl bg-green-600 px-4 py-3 font-bold text-white hover:bg-green-700"
          >
            Nova venda
          </button>
        )}
      </div>
    </div>
  );
}
