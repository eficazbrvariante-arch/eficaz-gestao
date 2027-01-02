"use client";

import Link from "next/link";
import { ChevronRight, CircleCheck, CircleX, ClipboardCheck, Package, ShoppingBag, Truck } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { Card } from "@/components/ui/card";
import type { OnlineOrdersOverview } from "@/modules/orders/online-orders-overview";
import { refreshOnlineOrdersAction } from "./actions";
import { SectionTitle } from "./dashboard-ui";
import { useAutoRefresh } from "./use-auto-refresh";

/** No quadro estreito (com Avisos do PDV ao lado) cabem menos pedidos na lista. */
const COMPACT_PREVIEW = 3;

const STEPS = [
  { status: "CONFIRMED", label: "Confirmados", icon: ClipboardCheck, on: "border-sky-500/60 bg-sky-500/15", ink: "text-sky-300" },
  { status: "PREPARING", label: "Em separação", icon: Package, on: "border-violet-500/60 bg-violet-500/15", ink: "text-violet-300" },
  { status: "SHIPPED", label: "Saiu para entrega", icon: Truck, on: "border-teal-500/60 bg-teal-500/15", ink: "text-teal-300" },
  { status: "CANCELLED", label: "Cancelados (7 dias)", icon: CircleX, on: "border-red-500/60 bg-red-500/15", ink: "text-red-300" },
] as const;

/** Quadro de pedidos do site. Atualiza sozinho a cada minuto enquanto a aba está à vista. */
export function OnlineOrdersPanel({
  initial,
  compact = false,
  className,
}: {
  initial: OnlineOrdersOverview;
  compact?: boolean;
  className?: string;
}) {
  const { data, offline } = useAutoRefresh(initial, refreshOnlineOrdersAction);
  const { counts, oldestWaiting, updatedAt } = data;
  const newOrders = compact ? data.newOrders.slice(0, COMPACT_PREVIEW) : data.newOrders;

  const waiting = counts.NEW > 0;
  return (
    <Card className={clsx(waiting && "border-amber-400/70", className)}>
      <div className="flex items-start justify-between gap-3">
        <SectionTitle icon={ShoppingBag}>Pedidos online</SectionTitle>
        <p className={clsx("shrink-0 text-xs", offline ? "font-semibold text-warning" : "text-text-secondary")}>
          {offline ? `Sem conexão. Dados das ${updatedAt}` : compact ? updatedAt : `Atualizado às ${updatedAt}`}
        </p>
      </div>

      <div className={clsx("grid grid-cols-1 gap-4", !compact && "lg:grid-cols-2")}>
        <div className="flex min-w-0 flex-col gap-2">
          <Link
            href="/pedidos?status=NEW"
            className={clsx(
              "flex flex-1 items-center rounded-xl border p-4 transition-colors duration-150",
              compact ? "min-h-20 gap-3" : "min-h-28 gap-4",
              waiting
                ? "border-amber-300 bg-gradient-to-br from-amber-300 to-amber-500 text-brand-contrast hover:from-amber-200 hover:to-amber-400"
                : "border-success/40 bg-success/10 text-foreground hover:bg-success/15"
            )}
          >
            {waiting ? (
              <span className={clsx("font-black leading-none tabular-nums", compact ? "text-5xl" : "text-6xl")}>{counts.NEW}</span>
            ) : (
              <CircleCheck aria-hidden="true" className="h-10 w-10 shrink-0 text-success" />
            )}
            <span className="min-w-0 flex-1" role="status">
              <span className="sr-only">{counts.NEW} </span>
              <span className="block text-lg font-bold leading-tight">
                {counts.NEW === 0
                  ? "Nenhum pedido esperando"
                  : counts.NEW === 1
                    ? "pedido novo esperando"
                    : "pedidos novos esperando"}
              </span>
              {oldestWaiting && (
                <span className="block text-sm font-medium">
                  {oldestWaiting === "agora" ? "Acabou de chegar" : `O mais antigo espera há ${oldestWaiting}`}
                </span>
              )}
            </span>
            <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0" />
          </Link>

          <div className={clsx("grid grid-cols-2 gap-2", compact && "min-[87.5rem]:grid-cols-1 min-[112rem]:grid-cols-2")}>
            {STEPS.map(({ status, label, icon: Icon, on, ink }) => (
              <Link
                key={status}
                href={`/pedidos?status=${status}`}
                className={clsx(
                  "flex min-h-14 items-center gap-2.5 rounded-xl border px-3 py-2 hover:bg-surface-hover",
                  counts[status] > 0 ? on : "border-border bg-surface-elevated"
                )}
              >
                <Icon
                  aria-hidden="true"
                  className={clsx("h-5 w-5 shrink-0", counts[status] > 0 ? ink : "text-text-secondary")}
                />
                <span className="text-2xl font-bold tabular-nums text-foreground">{counts[status]}</span>
                <span className="min-w-0 text-xs leading-tight text-foreground">{label}</span>
              </Link>
            ))}
          </div>
        </div>

        <div className="min-w-0">
          <p className="mb-1 text-sm font-semibold text-foreground">Últimos pedidos novos</p>
          {newOrders.length === 0 ? (
            <p className="py-2 text-sm text-text-secondary">Quando um cliente comprar no site, aparece aqui.</p>
          ) : (
            <ul className="divide-y divide-border">
              {newOrders.map((order) => (
                <li key={order.id}>
                  <Link
                    href={`/pedidos/${order.id}`}
                    className="flex min-h-11 items-center gap-3 rounded-md px-1 py-1.5 text-sm hover:bg-surface-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">
                        #{order.number} · {order.customerName}
                      </span>
                      <span className="block text-xs text-text-secondary">
                        {order.waiting === "agora" ? "Chegou agora" : `Há ${order.waiting}`}
                        {order.whatsapp && " · WhatsApp"}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground">{order.total}</span>
                    <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-secondary" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/pedidos" className="mt-2 inline-block text-sm text-text-secondary underline">
            Ver todos os pedidos
          </Link>
        </div>
      </div>
    </Card>
  );
}
