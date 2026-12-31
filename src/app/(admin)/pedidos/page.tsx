import Link from "next/link";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { formatBRL, formatDateTime, todayISO } from "@/lib/format";
import { parseCustomPeriod, PERIOD_LIST_LIMIT, periodWhere } from "@/lib/custom-period";
import { PeriodFilter } from "@/components/admin/period-filter";
import { ORDER_STATUS_LABELS } from "@/modules/orders/order-status";
import { canSell } from "@/lib/permissions";
import type { OrderStatus } from "@/generated/prisma/enums";
import { OrdersTable } from "./orders-table";

const FILTERS: { label: string; value: string }[] = [
  { label: "Todos", value: "" },
  { label: "Novos", value: "NEW" },
  { label: "Confirmados", value: "CONFIRMED" },
  { label: "Em separação", value: "PREPARING" },
  { label: "Saiu para entrega", value: "SHIPPED" },
  { label: "Concluídos", value: "COMPLETED" },
  { label: "Cancelados", value: "CANCELLED" },
];

function isOrderStatus(value: string | undefined): value is OrderStatus {
  return !!value && value in ORDER_STATUS_LABELS;
}

export default async function PedidosPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; de?: string; ate?: string }>;
}) {
  const { status, de, ate } = await searchParams;
  const period = parseCustomPeriod(de, ate);
  const createdAt = periodWhere(period);
  const dates = period ? { de: period.from, ate: period.to } : {};
  const user = await requireUser();

  const [orders, counts] = await Promise.all([
    prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        createdAt,
        ...(isOrderStatus(status) ? { status } : {}),
      },
      include: { _count: { select: { items: true } } },
      orderBy: { number: "desc" },
      take: period ? PERIOD_LIST_LIMIT : 100,
    }),
    prisma.order.groupBy({
      by: ["status"],
      where: { tenantId: user.tenantId, createdAt },
      _count: true,
    }),
  ]);

  const countByStatus = new Map(counts.map((c) => [c.status, c._count]));
  const newCount = countByStatus.get("NEW") ?? 0;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-foreground">Pedidos online</h1>
        <p className="text-sm text-text-muted">
          Pedidos recebidos pelo catálogo.
          {newCount > 0 && (
            <span className="ml-1 font-medium text-blue-700">
              {newCount} aguardando confirmação.
            </span>
          )}
        </p>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((filter) => {
          const isActive = (status ?? "") === filter.value;
          const count = filter.value
            ? (countByStatus.get(filter.value as OrderStatus) ?? 0)
            : orders.length;
          return (
            <Link
              key={filter.value}
              href={{ pathname: "/pedidos", query: { ...(filter.value && { status: filter.value }), ...dates } }}
              className={
                isActive
                  ? "rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
                  : "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              }
            >
              {filter.label}
              {filter.value && count > 0 && (
                <span className={isActive ? "ml-1 text-slate-300" : "ml-1 text-slate-400"}>
                  {count}
                </span>
              )}
            </Link>
          );
        })}
      </div>

      <div className="mb-4">
        <PeriodFilter period={period} today={todayISO()} count={orders.length} />
      </div>

      <OrdersTable
        // Trocar o filtro começa uma seleção nova: nada fica marcado fora da vista.
        key={`${status ?? ""}${period?.from ?? ""}${period?.to ?? ""}`}
        canManage={canSell(user.role)}
        emptyMessage={`Nenhum pedido ${status ? "com este status" : period ? "recebido" : "recebido ainda"}${period ? " neste período" : ""}.`}
        orders={orders.map((order) => ({
          id: order.id,
          number: order.number,
          status: order.status,
          createdAt: formatDateTime(order.createdAt),
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          whatsapp: order.origin === "WHATSAPP",
          fulfillment:
            order.fulfillment === "DELIVERY" ? "Entrega" : order.fulfillment === "PICKUP" ? "Retirada" : "A combinar",
          items: order._count.items,
          total: formatBRL(order.total),
        }))}
      />
    </div>
  );
}
