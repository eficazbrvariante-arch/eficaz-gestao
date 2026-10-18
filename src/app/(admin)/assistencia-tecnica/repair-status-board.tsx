import Link from "next/link";
import { CheckCircle2, ClipboardList, Flame, Inbox, Wrench, XCircle, type LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { formatBRL } from "@/lib/format";
import {
  REPAIR_ORDER_STATUS_LABELS,
  type RepairOrderStatusValue,
} from "@/lib/validations/repair-order";

export type RepairBoardOrder = {
  id: string;
  number: number;
  status: RepairOrderStatusValue;
  customerName: string | null;
  device: string;
  total: number;
  /** Dias desde a entrada (ou, no cancelado, desde o cancelamento). */
  days: number;
};

type Lane = {
  key: string;
  title: string;
  statuses: RepairOrderStatusValue[];
  icon: LucideIcon;
  /** Classes da coluna: fundo/borda suaves, cabeçalho e bolha do contador. */
  box: string;
  header: string;
  bubble: string;
  /** Acima de quantos dias a OS nessa coluna é sinalizada como parada. */
  staleAfterDays?: number;
};

/**
 * Colunas do painel, na ordem do fluxo da bancada. Entregue fica de fora — é
 * o que já saiu da loja; continua só na lista abaixo.
 */
const LANES: Lane[] = [
  {
    key: "entrada",
    title: "Entrada / análise",
    statuses: ["RECEIVED", "ANALYZING"],
    icon: Inbox,
    box: "border-slate-400/30 bg-slate-500/5",
    header: "text-slate-200",
    bubble: "bg-slate-500 text-white",
    staleAfterDays: 3,
  },
  {
    key: "orcamento",
    title: "Orçamento",
    statuses: ["AWAITING_APPROVAL"],
    icon: ClipboardList,
    box: "border-amber-400/40 bg-amber-400/10",
    header: "text-amber-300",
    bubble: "bg-amber-400 text-amber-950",
    staleAfterDays: 3,
  },
  {
    key: "conserto",
    title: "Em conserto",
    statuses: ["APPROVED", "IN_REPAIR", "AWAITING_PART"],
    icon: Wrench,
    box: "border-violet-400/40 bg-violet-500/10",
    header: "text-violet-300",
    bubble: "bg-violet-500 text-white",
    staleAfterDays: 7,
  },
  {
    key: "pronto",
    title: "Pronto para entregar",
    statuses: ["READY"],
    icon: CheckCircle2,
    box: "border-blue-400/40 bg-blue-500/10",
    header: "text-blue-300",
    bubble: "bg-blue-500 text-white",
    staleAfterDays: 7,
  },
  {
    key: "cancelado",
    title: "Cancelado (30 dias)",
    statuses: ["CANCELLED"],
    icon: XCircle,
    box: "border-red-400/40 bg-red-500/10",
    header: "text-red-300",
    bubble: "bg-red-500 text-white",
  },
];

function daysLabel(days: number) {
  if (days <= 0) return "hoje";
  if (days === 1) return "1 dia";
  return `${days} dias`;
}

export function RepairStatusBoard({ orders }: { orders: RepairBoardOrder[] }) {
  const openCount = orders.filter((order) => order.status !== "CANCELLED").length;
  const readyCount = orders.filter((order) => order.status === "READY").length;

  return (
    <section className="mb-6">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Painel da bancada</h2>
        <p className="text-sm text-text-muted">
          {openCount} OS em aberto · {readyCount} pronta{readyCount === 1 ? "" : "s"} para entregar
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {LANES.map((lane) => {
          const laneOrders = orders.filter((order) => lane.statuses.includes(order.status));
          const Icon = lane.icon;
          return (
            <div key={lane.key} className={clsx("flex flex-col rounded-xl border p-3", lane.box)}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className={clsx("flex items-center gap-1.5 text-sm font-semibold", lane.header)}>
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  {lane.title}
                </div>
                <span
                  className={clsx(
                    "min-w-7 rounded-full px-2 py-0.5 text-center text-sm font-bold",
                    lane.bubble
                  )}
                >
                  {laneOrders.length}
                </span>
              </div>

              {laneOrders.length === 0 ? (
                <p className="py-3 text-center text-xs text-text-muted">Nenhuma OS aqui.</p>
              ) : (
                <ul className="max-h-72 space-y-2 overflow-y-auto pr-0.5">
                  {laneOrders.map((order) => {
                    const stale = lane.staleAfterDays != null && order.days > lane.staleAfterDays;
                    return (
                      <li key={order.id}>
                        <Link
                          href={`/assistencia-tecnica/${order.id}`}
                          className="block rounded-lg border border-border bg-surface px-2.5 py-2 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-foreground">
                              OS{String(order.number).padStart(6, "0")}
                            </span>
                            <span
                              className={clsx(
                                "flex items-center gap-0.5 rounded px-1.5 py-0.5",
                                stale
                                  ? "bg-red-500/15 font-semibold text-red-400"
                                  : "text-text-muted"
                              )}
                              title={stale ? "Parada há mais tempo que o normal nesta etapa" : undefined}
                            >
                              {stale && <Flame className="h-3 w-3" aria-hidden />}
                              {daysLabel(order.days)}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                            {order.customerName ?? "Sem cliente"}
                          </p>
                          <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
                            <span className="truncate">{order.device}</span>
                            {order.total > 0 && <span className="shrink-0">{formatBRL(order.total)}</span>}
                          </div>
                          {lane.statuses.length > 1 && (
                            <p className="mt-1 text-[11px] text-text-muted">
                              {REPAIR_ORDER_STATUS_LABELS[order.status]}
                            </p>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
