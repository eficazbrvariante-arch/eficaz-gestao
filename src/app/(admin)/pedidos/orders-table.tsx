"use client";

import Link from "next/link";
import { useState } from "react";
import { clsx } from "@/lib/clsx";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ORDER_STATUS_LABELS } from "@/modules/orders/order-status";
import {
  BULK_CHUNK_SIZE,
  BULK_COMMANDS,
  CANCEL_REASONS,
  canApplyInBulk,
  isOpenOrder,
  type BulkStatus,
} from "@/modules/orders/bulk-order-actions";
import type { OrderStatus } from "@/generated/prisma/enums";
import { bulkUpdateOrderStatusAction } from "./actions";

const STATUS_STYLES: Record<OrderStatus, string> = {
  NEW: "bg-blue-50 text-blue-700",
  CONFIRMED: "bg-indigo-50 text-indigo-700",
  PREPARING: "bg-amber-50 text-amber-700",
  SHIPPED: "bg-purple-50 text-purple-700",
  COMPLETED: "bg-emerald-50 text-emerald-700",
  CANCELLED: "bg-red-50 text-red-700",
};

export type OrderRow = {
  id: string;
  number: number;
  status: OrderStatus;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  whatsapp: boolean;
  fulfillment: string;
  items: number;
  total: string;
};

const countOrders = (count: number) => `${count} ${count === 1 ? "pedido" : "pedidos"}`;

export function OrdersTable({
  orders,
  canManage,
  emptyMessage,
}: {
  orders: OrderRow[];
  canManage: boolean;
  emptyMessage: string;
}) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [command, setCommand] = useState<BulkStatus | null>(null);
  const [reason, setReason] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ ok: string | null; problems: string[] } | null>(null);

  const selectable = orders.filter((order) => isOpenOrder(order.status));
  // A lista se atualiza depois do lote: quem já foi concluído/cancelado sai da seleção sozinho.
  const selected = selectable.filter((order) => checked.has(order.id));
  const targets = command ? selected.filter((order) => canApplyInBulk(order.status, command)) : [];
  const skipped = selected.length - targets.length;
  const isCancel = command === "CANCELLED";
  const commandLabel = BULK_COMMANDS.find((item) => item.status === command)?.label ?? "";
  const running = progress !== null;

  const toggle = (id: string) =>
    setChecked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const closeDialog = () => {
    if (running) return;
    setCommand(null);
    setReason("");
  };

  async function run() {
    if (!command || targets.length === 0) return;
    const ids = targets.map((order) => order.id);
    let done = 0;
    const problems: string[] = [];
    setResult(null);
    for (let start = 0; start < ids.length; start += BULK_CHUNK_SIZE) {
      setProgress({ done: start, total: ids.length });
      try {
        const response = await bulkUpdateOrderStatusAction({
          orderIds: ids.slice(start, start + BULK_CHUNK_SIZE),
          status: command,
          reason: isCancel ? reason : undefined,
        });
        if ("error" in response) {
          problems.push(response.error);
          break;
        }
        done += response.done;
        problems.push(...response.failed.map((item) => `Pedido #${item.number}: ${item.error}`));
      } catch {
        // Sem resposta, não dá para saber se este grupo foi gravado: para aqui e manda conferir.
        problems.push("A conexão falhou no meio. Atualize a página (F5) e confira os pedidos que faltaram.");
        break;
      }
    }
    setResult({
      ok: done > 0 ? `Pronto! ${countOrders(done)} ${done === 1 ? "marcado" : "marcados"} como ${ORDER_STATUS_LABELS[command]}.` : null,
      problems,
    });
    setProgress(null);
    setCommand(null);
    setReason("");
    setChecked(new Set());
  }

  return (
    <div>
      {result && (
        <div
          role="status"
          className={clsx(
            "mb-4 rounded-xl border p-4 text-sm text-foreground",
            result.problems.length > 0 ? "border-warning/40 bg-warning/10" : "border-success/40 bg-success/10"
          )}
        >
          {result.ok && <p className="font-semibold">{result.ok}</p>}
          {result.problems.length > 0 && (
            <>
              <p className="font-semibold">Atenção:</p>
              <ul className="list-disc pl-5">
                {result.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {selected.length > 0 && (
        <div className="sticky top-2 z-20 mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-border-active bg-surface-elevated p-3 shadow-lg">
          <p role="status" className="mr-2 text-sm font-semibold text-foreground">
            {countOrders(selected.length)} {selected.length === 1 ? "selecionado" : "selecionados"}
          </p>
          {BULK_COMMANDS.map((item) => (
            <Button
              key={item.status}
              type="button"
              fullWidth={false}
              variant={item.status === "CANCELLED" ? "danger" : "secondary"}
              className="min-h-10"
              disabled={!selected.some((order) => canApplyInBulk(order.status, item.status))}
              onClick={() => setCommand(item.status)}
            >
              {item.label}
            </Button>
          ))}
          <Button
            type="button"
            variant="ghost"
            fullWidth={false}
            className="min-h-10"
            onClick={() => setChecked(new Set())}
          >
            Limpar seleção
          </Button>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-slate-500">
            <tr>
              {canManage && (
                <th className="w-10 py-1 pl-2">
                  <label className="flex h-10 w-10 cursor-pointer items-center justify-center">
                    <span className="sr-only">Selecionar todos os pedidos em aberto desta lista</span>
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-green-600"
                      disabled={selectable.length === 0}
                      checked={selectable.length > 0 && selected.length === selectable.length}
                      ref={(input) => {
                        if (input) input.indeterminate = selected.length > 0 && selected.length < selectable.length;
                      }}
                      onChange={(event) =>
                        setChecked(new Set(event.target.checked ? selectable.map((order) => order.id) : []))
                      }
                    />
                  </label>
                </th>
              )}
              <th className="px-4 py-3 font-medium">Pedido</th>
              <th className="px-4 py-3 font-medium">Data</th>
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Recebimento</th>
              <th className="px-4 py-3 font-medium">Itens</th>
              <th className="px-4 py-3 font-medium">Total</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => (
              <tr
                key={order.id}
                className={clsx(
                  "border-b border-slate-100 last:border-0",
                  checked.has(order.id) && isOpenOrder(order.status) && "bg-green-50"
                )}
              >
                {canManage && (
                  <td className="py-1 pl-2">
                    {isOpenOrder(order.status) && (
                      <label className="flex h-10 w-10 cursor-pointer items-center justify-center">
                        <span className="sr-only">Selecionar pedido #{order.number}</span>
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-green-600"
                          checked={checked.has(order.id)}
                          onChange={() => toggle(order.id)}
                        />
                      </label>
                    )}
                  </td>
                )}
                <td className="px-4 py-3 font-medium text-slate-900">#{order.number}</td>
                <td className="px-4 py-3 text-slate-500">{order.createdAt}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-900">{order.customerName}</span>
                    {order.whatsapp && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        WhatsApp
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">{order.customerPhone}</div>
                </td>
                <td className="px-4 py-3 text-slate-500">{order.fulfillment}</td>
                <td className="px-4 py-3 text-slate-500">{order.items}</td>
                <td className="px-4 py-3 text-slate-900">{order.total}</td>
                <td className="px-4 py-3">
                  <span className={`rounded px-2 py-0.5 text-xs ${STATUS_STYLES[order.status]}`}>
                    {ORDER_STATUS_LABELS[order.status]}
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  <Link href={`/pedidos/${order.id}`} className="text-sm text-slate-600 hover:underline">
                    Abrir
                  </Link>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={canManage ? 9 : 8} className="px-4 py-6 text-center text-slate-400">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog
        open={command !== null}
        onClose={closeDialog}
        title={isCancel ? `Cancelar ${countOrders(targets.length)}?` : `${commandLabel}: ${countOrders(targets.length)}?`}
        footer={
          <>
            <Button type="button" variant="secondary" fullWidth={false} disabled={running} onClick={closeDialog}>
              Voltar
            </Button>
            <Button
              type="button"
              variant={isCancel ? "danger" : "brand"}
              fullWidth={false}
              disabled={running || (isCancel && reason.trim().length < 3)}
              onClick={run}
            >
              {progress
                ? `Processando ${progress.done} de ${progress.total}...`
                : isCancel
                  ? `Cancelar ${countOrders(targets.length)}`
                  : "Sim, aplicar"}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-foreground">
          <p>{targets.map((order) => `#${order.number}`).join(", ")}</p>
          {skipped > 0 && (
            <p className="text-text-secondary">
              {countOrders(skipped)} {skipped === 1 ? "fica" : "ficam"} de fora: já {skipped === 1 ? "passou" : "passaram"}{" "}
              dessa etapa.
            </p>
          )}
          {command === "COMPLETED" && <p>O estoque dos pedidos que ainda não baixaram sai agora.</p>}
          {isCancel && (
            <>
              <p className="font-semibold text-danger">Não dá para desfazer. O estoque já baixado volta.</p>
              <fieldset disabled={running}>
                <legend className="mb-2 font-medium">Motivo (vale para todos)</legend>
                <div className="mb-2 flex flex-wrap gap-2">
                  {CANCEL_REASONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={reason === option}
                      onClick={() => setReason(option)}
                      className={clsx(
                        "min-h-10 rounded-lg border px-3",
                        reason === option
                          ? "border-brand bg-brand text-brand-contrast"
                          : "border-border bg-surface hover:bg-surface-hover"
                      )}
                    >
                      {option}
                    </button>
                  ))}
                </div>
                <Input
                  aria-label="Outro motivo"
                  placeholder="Ou escreva outro motivo"
                  maxLength={200}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </fieldset>
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
