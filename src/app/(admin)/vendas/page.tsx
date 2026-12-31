import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { formatBRL, formatDateTime, formatISODate, periodRange, todayISO } from "@/lib/format";
import { canCancelSale, canManageRepairOrders, canReviseSale, canSell, canViewAllSales } from "@/lib/permissions";
import { MAX_SEARCH_LENGTH, parseSaleSearch } from "@/modules/sales/sale-search";
import { SALE_SEARCH_LIMIT, searchSaleIds } from "@/modules/sales/sale-search-service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PeriodPicker } from "../relatorios/report-nav";

const STATUS_FILTERS = [
  { label: "Todas", value: "" },
  { label: "Concluídas", value: "COMPLETED" },
  { label: "Canceladas", value: "CANCELLED" },
] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Diferente do padrão dos Relatórios (mês atual) — Vendas começa só no dia de hoje. */
function resolveSalesPeriod(searchParams: { de?: string; ate?: string }) {
  const today = todayISO();
  const from = ISO_DATE.test(searchParams.de ?? "") ? searchParams.de! : today;
  const to = ISO_DATE.test(searchParams.ate ?? "") ? searchParams.ate! : today;
  return from > to ? { from: to, to: from } : { from, to };
}

/** Quantas vendas do caixa aberto o colaborador (não Admin/Gerente) consegue ver. */
const SELLER_RECENT_LIMIT = 30;

export default async function VendasPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; cashRegisterId?: string; de?: string; ate?: string; q?: string | string[] }>;
}) {
  const { status, cashRegisterId, de, ate, q: rawQ } = await searchParams;
  const user = await requireUser();

  const seeAll = canViewAllSales(user.role);
  if (!seeAll && !canSell(user.role)) redirect("/vendas/buscar");

  // Vendedor só vê as vendas do caixa que estiver aberto agora — não
  // necessariamente o que ele mesmo abriu (o caixa é um só, físico, e pode
  // passar de um vendedor pro outro no mesmo turno sem fechar) — e só
  // enquanto durar aberto: some da lista assim que fecha. Admin/Gerente
  // (seeAll) podem entrar num caixa específico, aberto ou já fechado, a
  // partir do Histórico de caixas — `cashRegisterId` na URL, nunca
  // escolhido por Vendedor (que não tem esse link disponível).
  let filterCashRegisterId: string | null = null;
  if (!seeAll) {
    const register = await prisma.cashRegister.findFirst({
      where: { tenantId: user.tenantId, status: "OPEN" },
      orderBy: { openedAt: "desc" },
      select: { id: true },
    });
    if (!register) {
      return (
        <div>
          <h1 className="mb-1 text-xl font-semibold text-foreground">Vendas</h1>
          <p className="mb-6 text-sm text-text-muted">
            Nenhum caixa aberto no momento — as vendas aparecem aqui a partir da abertura do
            caixa, e somem quando ele for fechado.
          </p>
          <Link
            href="/caixa"
            className="inline-block rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Ir para o Caixa
          </Link>
        </div>
      );
    }
    filterCashRegisterId = register.id;
  } else if (cashRegisterId) {
    filterCashRegisterId = cashRegisterId;
  }

  // Só filtra por data na navegação geral — quem entra num caixa específico
  // (Admin/Gerente vindo do Histórico de caixas) quer ver tudo daquele caixa,
  // não só o dia de hoje.
  const isSpecificRegisterView = seeAll && Boolean(cashRegisterId);
  const period = resolveSalesPeriod({ de, ate });
  const { start, end } = periodRange(period.from, period.to);

  // OS de Assistência Técnica aparecem juntas nesta lista só pra comparação
  // visual (tag "OS") — nunca vira Sale de verdade, então não duplica em
  // estoque/comissão (o pagamento de OS já é lançado no caixa por outro
  // caminho, ver `repair-payment-service.ts`). Só quem tem acesso à
  // Assistência Técnica vê essas linhas; "Canceladas" nunca traz OS, já que
  // pagamento de OS não tem o conceito de "venda cancelada".
  const showOsRows = canManageRepairOrders(user.role) && status !== "CANCELLED";

  // Busca em todos os dias: só Admin/Gerente. Para os outros o `q` da URL é
  // ignorado, e continua valendo só o caixa aberto.
  const q = seeAll && !isSpecificRegisterView && typeof rawQ === "string" ? rawQ.trim().slice(0, MAX_SEARCH_LENGTH) : "";
  const searchTerm = parseSaleSearch(q);
  const found = searchTerm
    ? await searchSaleIds(user.tenantId, searchTerm, {
        status: status === "COMPLETED" || status === "CANCELLED" ? status : undefined,
        includeOs: showOsRows,
      })
    : null;

  // Colaborador (quem não é Admin/Gerente) só enxerga as últimas
  // `SELLER_RECENT_LIMIT` vendas do caixa aberto. Admin/Gerente seguem com até 100.
  const rowLimit = seeAll ? 100 : SELLER_RECENT_LIMIT;

  const [sales, viewedRegister, repairOrderPayments] = await Promise.all([
    prisma.sale.findMany({
      where: {
        tenantId: user.tenantId,
        ...(filterCashRegisterId ? { cashRegisterId: filterCashRegisterId } : {}),
        ...(status === "COMPLETED" || status === "CANCELLED" ? { status } : {}),
        ...(found
          ? { id: { in: found.saleIds } }
          : isSpecificRegisterView
            ? {}
            : { createdAt: { gte: start, lt: end } }),
      },
      include: {
        customer: { select: { name: true } },
        seller: { select: { name: true } },
        payments: true,
        cashRegister: { select: { status: true } },
        _count: { select: { items: true } },
      },
      orderBy: { number: "desc" },
      take: rowLimit,
    }),
    seeAll && cashRegisterId
      ? prisma.cashRegister.findFirst({
          where: { id: cashRegisterId, tenantId: user.tenantId },
          include: { openedBy: { select: { name: true } }, closedBy: { select: { name: true } } },
        })
      : null,
    showOsRows
      ? prisma.repairOrderPayment.findMany({
          where: {
            tenantId: user.tenantId,
            ...(filterCashRegisterId ? { cashRegisterId: filterCashRegisterId } : {}),
            ...(found
              ? { id: { in: found.osPaymentIds } }
              : isSpecificRegisterView
                ? {}
                : { createdAt: { gte: start, lt: end } }),
            repairOrder: { status: { not: "CANCELLED" } },
          },
          include: {
            repairOrder: {
              select: {
                id: true,
                number: true,
                customer: { select: { name: true } },
                seller: { select: { name: true } },
                _count: { select: { items: true } },
              },
            },
          },
          orderBy: { createdAt: "desc" },
          take: rowLimit,
        })
      : Promise.resolve([]),
  ]);

  type SaleRow = {
    key: string;
    kind: "SALE" | "OS";
    displayNumber: string;
    createdAt: Date;
    customerName: string;
    sellerName: string;
    itemsCount: number;
    total: number;
    discount: number;
    statusLabel: string;
    statusClassName: string;
    comprovanteHref: string;
    editHref: string | null;
    edited: boolean;
    cancelHref: string | null;
  };

  const saleRows: SaleRow[] = sales.map((sale) => ({
    key: `sale-${sale.id}`,
    kind: "SALE",
    displayNumber: `#${sale.number}`,
    createdAt: sale.createdAt,
    customerName: sale.customer?.name ?? "Consumidor final",
    sellerName: sale.seller.name,
    itemsCount: sale._count.items,
    total: Number(sale.total),
    discount: Number(sale.discount),
    statusLabel: sale.status === "CANCELLED" ? "Cancelada" : "Concluída",
    statusClassName:
      sale.status === "CANCELLED"
        ? "rounded bg-red-50 px-2 py-0.5 text-xs text-red-700"
        : "rounded bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700",
    comprovanteHref: `/vendas/${sale.id}`,
    editHref:
      sale.status === "COMPLETED" && sale.cashRegister.status === "OPEN" && canReviseSale(user.role)
        ? `/vendas/${sale.id}/editar`
        : null,
    edited: sale.editedAt !== null,
    cancelHref:
      sale.status === "COMPLETED" && canCancelSale(user.role) ? `/vendas/${sale.id}?cancelar=1` : null,
  }));

  const osRows: SaleRow[] = repairOrderPayments.map((payment) => ({
    key: `os-${payment.id}`,
    kind: "OS",
    displayNumber: `OS #${String(payment.repairOrder.number).padStart(6, "0")}`,
    createdAt: payment.createdAt,
    customerName: payment.repairOrder.customer?.name ?? "Consumidor final",
    sellerName: payment.repairOrder.seller.name,
    itemsCount: payment.repairOrder._count.items,
    total: Number(payment.amount),
    discount: 0,
    statusLabel: "Recebido",
    statusClassName: "rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-700",
    comprovanteHref: `/assistencia-tecnica/${payment.repairOrder.id}/cupom`,
    editHref: null,
    edited: false,
    cancelHref: null,
  }));

  const rows = [...saleRows, ...osRows]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, seeAll ? undefined : SELLER_RECENT_LIMIT);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Vendas</h1>
          <p className="text-sm text-text-muted">
            {found
              ? "Busca em todos os dias."
              : isSpecificRegisterView
              ? "Vendas deste caixa."
              : `${!seeAll ? `Últimas ${SELLER_RECENT_LIMIT} vendas do caixa aberto` : "Histórico de vendas"} · ${formatISODate(period.from)}${period.from !== period.to ? ` a ${formatISODate(period.to)}` : ""}`}
          </p>
        </div>
        <Link
          href="/pdv"
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Nova venda
        </Link>
      </div>

      {viewedRegister && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
          <span className="text-slate-600">
            Caixa aberto por <strong>{viewedRegister.openedBy.name}</strong> em{" "}
            {formatDateTime(viewedRegister.openedAt)}
            {viewedRegister.closedAt && (
              <>
                {" "}
                · fechado por <strong>{viewedRegister.closedBy?.name ?? "-"}</strong> em{" "}
                {formatDateTime(viewedRegister.closedAt)}
              </>
            )}
          </span>
          <Link href="/vendas" className="font-medium text-slate-700 hover:underline">
            ← Ver todas as vendas
          </Link>
        </div>
      )}

      {seeAll && !isSpecificRegisterView && (
        <form action="/vendas" role="search" className="mb-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
          {status && <input type="hidden" name="status" value={status} />}
          <Label htmlFor="busca-vendas">Buscar venda em todos os dias</Label>
          <div className="flex flex-wrap gap-2">
            {/* A `key` faz o campo acompanhar a URL ao limpar a busca. */}
            <Input
              key={q}
              id="busca-vendas"
              name="q"
              type="search"
              defaultValue={q}
              maxLength={MAX_SEARCH_LENGTH}
              autoComplete="off"
              placeholder="Ex.: 11703, Maria, película"
              aria-describedby="busca-vendas-ajuda"
              className="min-h-11 min-w-0 flex-1 basis-56"
            />
            <Button type="submit" fullWidth={false} className="min-h-11 px-6">
              Buscar
            </Button>
            {found && (
              <Link
                href={status ? `/vendas?status=${encodeURIComponent(status)}` : "/vendas"}
                className="flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium text-foreground hover:bg-surface-hover"
              >
                Limpar busca
              </Link>
            )}
          </div>
          <p id="busca-vendas-ajuda" className="mt-2 text-xs text-text-secondary">
            Número da venda, cliente, telefone, CPF, produto, vendedor ou valor (ex.: 50,00).
          </p>
          {found && (
            <p role="status" className="mt-3 text-sm font-semibold text-foreground">
              {found.hasMore
                ? `Muitos resultados: mostrando só os mais novos (até ${SALE_SEARCH_LIMIT}). Digite mais alguma coisa para achar a venda certa.`
                : `${rows.length} ${rows.length === 1 ? "resultado" : "resultados"} para “${q}”.`}
            </p>
          )}
        </form>
      )}

      {!isSpecificRegisterView && !found && (
        <PeriodPicker period={period} extraParams={{ status }} />
      )}

      <div className="mb-4 flex gap-2">
        {STATUS_FILTERS.map((filter) => {
          const isActive = (status ?? "") === filter.value;
          const query = new URLSearchParams();
          if (filter.value) query.set("status", filter.value);
          if (viewedRegister) query.set("cashRegisterId", viewedRegister.id);
          if (found) {
            query.set("q", q);
          } else if (!isSpecificRegisterView) {
            query.set("de", period.from);
            query.set("ate", period.to);
          }
          const queryString = query.toString();
          return (
            <Link
              key={filter.value}
              href={queryString ? `/vendas?${queryString}` : "/vendas"}
              className={
                isActive
                  ? "rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
                  : "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
              }
            >
              {filter.label}
            </Link>
          );
        })}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-slate-500">
            <tr>
              {showOsRows && <th className="px-4 py-3 font-medium">Tipo</th>}
              <th className="px-4 py-3 font-medium">Venda</th>
              <th className="px-4 py-3 font-medium">Data</th>
              <th className="px-4 py-3 font-medium">Cliente</th>
              <th className="px-4 py-3 font-medium">Vendedor</th>
              <th className="px-4 py-3 font-medium">Itens</th>
              <th className="px-4 py-3 font-medium">Total</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-slate-100 last:border-0">
                {showOsRows && (
                  <td className="px-4 py-3">
                    <span
                      className={
                        row.kind === "OS"
                          ? "rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                          : "rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600"
                      }
                    >
                      {row.kind === "OS" ? "OS" : "PDV"}
                    </span>
                  </td>
                )}
                <td className="px-4 py-3 font-medium text-slate-900">
                  {row.displayNumber}
                  {/* Junto do número, e não no fim da linha: no celular o fim fica fora da tela. */}
                  {row.editHref && (
                    <Link
                      href={row.editHref}
                      aria-label={`Editar a venda ${row.displayNumber}`}
                      className="mt-1 flex min-h-9 w-fit items-center rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
                    >
                      Editar
                    </Link>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-500">{formatDateTime(row.createdAt)}</td>
                <td className="px-4 py-3 text-slate-500">{row.customerName}</td>
                <td className="px-4 py-3 text-slate-500">{row.sellerName}</td>
                <td className="px-4 py-3 text-slate-500">{row.itemsCount}</td>
                <td className="px-4 py-3 text-slate-900">
                  {formatBRL(row.total)}
                  {row.discount > 0 && (
                    <div className="text-xs text-slate-400">desc. {formatBRL(row.discount)}</div>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={row.statusClassName}>{row.statusLabel}</span>
                  {row.edited && <span className="mt-1 block text-xs text-slate-600">Editada</span>}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex justify-end gap-3">
                    <Link href={row.comprovanteHref} className="text-sm text-slate-600 hover:underline">
                      Comprovante
                    </Link>
                    {row.cancelHref && (
                      <Link href={row.cancelHref} className="text-sm text-red-600 hover:underline">
                        Cancelar
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={showOsRows ? 9 : 8} className="px-4 py-6 text-center text-slate-400">
                  {found
                    ? "Nenhuma venda encontrada."
                    : isSpecificRegisterView
                    ? "Nenhuma venda registrada ainda."
                    : "Nenhuma venda encontrada nesse período."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
