import { Banknote, ClipboardCheck, CreditCard, QrCode, ShoppingCart } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays } from "@/lib/permissions";
import { formatBRL, todayISO } from "@/lib/format";
import { parseCustomPeriod, PERIOD_LIST_LIMIT, periodWhere } from "@/lib/custom-period";
import { PeriodFilter } from "@/components/admin/period-filter";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { NoDisplayPermission } from "../no-permission";
import { CashClosingList } from "../cash-closing-list";
import { BackLink, FilterTab } from "../section-ui";

type SearchParams = Promise<{ ver?: string; revendedor?: string; de?: string; ate?: string }>;

export default async function FechamentosPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;
  const { ver, revendedor, de, ate } = await searchParams;
  const period = parseCustomPeriod(de, ate);
  const onlyPending = ver !== "todos";

  const [closings, pending, resellers] = await Promise.all([
    listStoreCashClosings(user.tenantId, {
      onlyPending,
      resellerId: revendedor || undefined,
      take: period ? PERIOD_LIST_LIMIT : 60,
      createdAt: periodWhere(period),
    }),
    listStoreCashClosings(user.tenantId, { onlyPending: true, take: 200 }),
    prisma.reseller.findMany({
      where: { tenantId: user.tenantId, channel: "DISPLAY", cashClosings: { some: {} } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const sum = (key: "total" | "pixTotal" | "cashTotal" | "debitTotal" | "creditTotal") =>
    pending.reduce((acc, c) => acc + c[key], 0);

  const query = (params: { ver?: string; revendedor?: string }) => {
    const q = new URLSearchParams();
    if (params.ver) q.set("ver", params.ver);
    if (params.revendedor) q.set("revendedor", params.revendedor);
    if (period) {
      q.set("de", period.from);
      q.set("ate", period.to);
    }
    const s = q.toString();
    return s ? `/expositores/fechamentos?${s}` : "/expositores/fechamentos";
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fechamentos de caixa"
        description="Cópia de cada caixa fechado pelos representantes no portal, com os meios de pagamento e as vendas. Conferir só tira o aviso — não mexe no acerto."
        actions={<BackLink />}
      />

      <section aria-label="Resumo do que falta conferir" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile
          label="Caixas para conferir"
          value={String(pending.length)}
          tone={pending.length > 0 ? "amber" : "green"}
          icon={ClipboardCheck}
        >
          <p className="mt-1 text-xs text-text-secondary">{formatBRL(sum("total"))} vendidos neles</p>
        </StatTile>
        <StatTile
          label="Cartão na máquina Eficaz BR"
          value={formatBRL(sum("debitTotal") + sum("creditTotal"))}
          tone="blue"
          icon={CreditCard}
        >
          <p className="mt-1 text-xs text-text-secondary">
            Débito {formatBRL(sum("debitTotal"))} · crédito {formatBRL(sum("creditTotal"))}
          </p>
        </StatTile>
        <StatTile label="Pix" value={formatBRL(sum("pixTotal"))} tone="teal" icon={QrCode}>
          <p className="mt-1 text-xs text-text-secondary">A conferir</p>
        </StatTile>
        <StatTile label="Dinheiro" value={formatBRL(sum("cashTotal"))} tone="green" icon={Banknote}>
          <p className="mt-1 text-xs text-text-secondary">A conferir</p>
        </StatTile>
      </section>

      <Card>
        <SectionTitle icon={ShoppingCart}>Caixas fechados</SectionTitle>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <FilterTab href={query({ revendedor })} active={onlyPending}>
            Para conferir ({pending.length})
          </FilterTab>
          <FilterTab href={query({ ver: "todos", revendedor })} active={!onlyPending}>
            Todos
          </FilterTab>
          {resellers.length > 1 && (
            <span className="ml-auto flex flex-wrap gap-2">
              <FilterTab href={query({ ver })} active={!revendedor}>
                Todos os representantes
              </FilterTab>
              {resellers.map((r) => (
                <FilterTab key={r.id} href={query({ ver, revendedor: r.id })} active={revendedor === r.id}>
                  {r.name}
                </FilterTab>
              ))}
            </span>
          )}
        </div>
        <div className="mb-4">
          <PeriodFilter period={period} today={todayISO()} count={closings.length} />
        </div>
        <CashClosingList
          closings={closings}
          emptyText={period ? "Nenhum caixa neste período." : onlyPending ? "Tudo conferido. Nenhum fechamento novo." : "Nenhum fechamento de caixa ainda."}
        />
      </Card>
    </div>
  );
}
