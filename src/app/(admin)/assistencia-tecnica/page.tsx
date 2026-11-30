import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canManageRepairOrders, canManageRepairOrderCostAnytime } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { formatBRL, formatDate, formatISODate, periodRange } from "@/lib/format";
import {
  REPAIR_ORDER_STATUS_BADGE_CLASSES,
  REPAIR_ORDER_STATUS_LABELS,
} from "@/lib/validations/repair-order";
import { StatCard } from "@/components/admin/stat-card";
import { repairOrderTotalCost } from "@/modules/repairs/repair-service-catalog";
import { PeriodPicker } from "../relatorios/report-nav";
import { resolvePeriod } from "../relatorios/period";
import { RepairStatusBoard, type RepairBoardOrder } from "./repair-status-board";
import { Pagination } from "@/components/ui/pagination";
import type { Prisma } from "@/generated/prisma/client";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Cancelados aparecem no painel só por um tempo — depois ficam apenas na lista. */
const BOARD_CANCELLED_WINDOW_DAYS = 30;

const PAGE_SIZE_VALUES = [20, 50, 100];

/**
 * Filtro da lista de OS. Além de cliente/aparelho/defeito, acha a OS pelo que
 * o cliente traz na garantia: número da OS ("123" ou "OS000123"), IMEI,
 * telefone/WhatsApp ou CPF/CNPJ.
 */
function repairOrderSearch(tenantId: string, q: string | undefined): Prisma.RepairOrderWhereInput {
  if (!q) return { tenantId };
  const numberMatch = /^(?:os)?\s*0*(\d{1,9})$/i.exec(q);
  return {
    tenantId,
    OR: [
      ...(numberMatch ? [{ number: Number(numberMatch[1]) }] : []),
      { brand: { contains: q, mode: "insensitive" } },
      { model: { contains: q, mode: "insensitive" } },
      { imei: { contains: q, mode: "insensitive" } },
      { reportedDefects: { contains: q, mode: "insensitive" } },
      { customer: { name: { contains: q, mode: "insensitive" } } },
      { customer: { phone: { contains: q, mode: "insensitive" } } },
      { customer: { whatsapp: { contains: q, mode: "insensitive" } } },
      { customer: { document: { contains: q, mode: "insensitive" } } },
    ],
  };
}

function wholeDaysBetween(from: Date, to: Date) {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY_MS));
}

export default async function AssistenciaTecnicaPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    de?: string;
    ate?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const { q: rawQ, page: rawPage, pageSize: rawPageSize, ...periodParams } = await searchParams;
  const q = rawQ?.trim() || undefined;
  const page = Math.max(1, Number(rawPage) || 1);
  const pageSize = PAGE_SIZE_VALUES.includes(Number(rawPageSize)) ? Number(rawPageSize) : 50;
  const user = await requireUser();
  if (!canManageRepairOrders(user.role)) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
        Seu perfil não tem permissão para acessar a assistência técnica.
      </div>
    );
  }

  const canSeeFinancials = canManageRepairOrderCostAnytime(user.role);
  const period = resolvePeriod(periodParams);
  const { start, end } = periodRange(period.from, period.to);
  const now = new Date();
  const cancelledSince = new Date(now.getTime() - BOARD_CANCELLED_WINDOW_DAYS * DAY_MS);

  const listWhere = repairOrderSearch(user.tenantId, q);

  const [orders, totalOrders, financialOrders, boardOrders] = await Promise.all([
    prisma.repairOrder.findMany({
      where: listWhere,
      include: {
        customer: { select: { name: true } },
        items: { select: { unitPrice: true, quantity: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.repairOrder.count({ where: listWhere }),
    canSeeFinancials
      ? prisma.repairOrder.findMany({
          where: {
            tenantId: user.tenantId,
            status: { not: "CANCELLED" },
            createdAt: { gte: start, lt: end },
          },
          select: {
            discount: true,
            costPrice: true,
            items: { select: { unitPrice: true, quantity: true, unitCost: true } },
          },
        })
      : Promise.resolve(null),
    // Painel da bancada: tudo que ainda não foi entregue, sem a busca nem o
    // paginação da lista; cancelados só os recentes.
    prisma.repairOrder.findMany({
      where: {
        tenantId: user.tenantId,
        OR: [
          { status: { notIn: ["DELIVERED", "CANCELLED"] } },
          { status: "CANCELLED", updatedAt: { gte: cancelledSince } },
        ],
      },
      select: {
        id: true,
        number: true,
        status: true,
        brand: true,
        model: true,
        discount: true,
        createdAt: true,
        updatedAt: true,
        customer: { select: { name: true } },
        items: { select: { unitPrice: true, quantity: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const board: RepairBoardOrder[] = boardOrders.map((order) => {
    const gross = order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0);
    return {
      id: order.id,
      number: order.number,
      status: order.status,
      customerName: order.customer?.name ?? null,
      device: `${order.brand} ${order.model}`.trim(),
      total: Math.max(0, gross - Number(order.discount)),
      days: wholeDaysBetween(order.status === "CANCELLED" ? order.updatedAt : order.createdAt, now),
    };
  });

  const financials = financialOrders?.reduce(
    (acc, order) => {
      const gross = order.items.reduce(
        (sum, item) => sum + Number(item.unitPrice) * item.quantity,
        0
      );
      acc.revenue += Math.max(0, gross - Number(order.discount));
      acc.cost += repairOrderTotalCost(order.costPrice, order.items);
      return acc;
    },
    { revenue: 0, cost: 0 }
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Assistência Técnica</h1>
          <p className="text-sm text-text-muted">Ordens de serviço de reparo e manutenção.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/assistencia-tecnica/servicos"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Serviços e preços
          </Link>
          <Link
            href="/assistencia-tecnica/novo"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Nova OS
          </Link>
        </div>
      </div>

      {canSeeFinancials && financials && (
        <div className="mb-6">
          <p className="mb-2 text-sm text-slate-500">
            Faturamento, gastos e lucro de {formatISODate(period.from)} a{" "}
            {formatISODate(period.to)}.
          </p>
          <PeriodPicker period={period} extraParams={{ q }} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard label="Faturamento" value={formatBRL(financials.revenue)} />
            <StatCard label="Gastos (custo de peças e serviços)" value={formatBRL(financials.cost)} />
            <StatCard
              label="Lucro"
              value={formatBRL(financials.revenue - financials.cost)}
              tone={financials.revenue - financials.cost >= 0 ? "positive" : "negative"}
            />
          </div>
        </div>
      )}

      <RepairStatusBoard orders={board} />

      <form className="mb-4 flex gap-2">
        {canSeeFinancials && (
          <>
            <input type="hidden" name="de" value={period.from} />
            <input type="hidden" name="ate" value={period.to} />
          </>
        )}
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Buscar por nº da OS, cliente, telefone, CPF, IMEI, aparelho ou defeito..."
          className="w-full min-w-0 flex-1 rounded-md border border-border px-3 py-2 text-sm text-foreground focus:border-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500 sm:w-72 sm:flex-none"
        />
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Buscar
        </button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Nº OS</th>
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Aparelho</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Entrada</th>
              <th className="px-4 py-3 font-medium">Valor</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {orders.map((order) => {
              const total = order.items.reduce(
                (sum, item) => sum + Number(item.unitPrice) * item.quantity,
                0
              );
              return (
                <tr key={order.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-3 text-slate-900">
                    OS{String(order.number).padStart(6, "0")}
                  </td>
                  <td className="px-4 py-3 text-slate-900">{order.customer?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-500">
                    {order.brand} {order.model}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded px-2 py-0.5 text-xs font-medium ${REPAIR_ORDER_STATUS_BADGE_CLASSES[order.status]}`}
                    >
                      {REPAIR_ORDER_STATUS_LABELS[order.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-500">{formatDate(order.createdAt)}</td>
                  <td className="px-4 py-3 text-slate-900">
                    {formatBRL(Math.max(0, total - Number(order.discount)))}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/assistencia-tecnica/${order.id}`}
                      className="text-sm text-slate-600 hover:underline"
                    >
                      Ver
                    </Link>
                  </td>
                </tr>
              );
            })}
            {orders.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                  Nenhuma ordem de serviço encontrada.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {totalOrders > 0 && (
          <Pagination page={page} pageSize={pageSize} total={totalOrders} itemLabel="OS" />
        )}
      </div>
    </div>
  );
}
