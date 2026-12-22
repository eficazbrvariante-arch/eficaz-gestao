import Link from "next/link";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { StatCard } from "@/components/admin/stat-card";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { NoDisplayPermission } from "../no-permission";
import { CashClosingList } from "../cash-closing-list";

type SearchParams = Promise<{ ver?: string; revendedor?: string }>;

export default async function FechamentosPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;
  const { ver, revendedor } = await searchParams;
  const onlyPending = ver !== "todos";

  const [closings, pending, resellers] = await Promise.all([
    listStoreCashClosings(user.tenantId, { onlyPending, resellerId: revendedor || undefined, take: 60 }),
    listStoreCashClosings(user.tenantId, { onlyPending: true, take: 200 }),
    prisma.reseller.findMany({
      where: { tenantId: user.tenantId, cashClosings: { some: {} } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const sum = (key: "total" | "pixTotal" | "cashTotal" | "debitTotal" | "creditTotal") =>
    pending.reduce((acc, c) => acc + c[key], 0);

  const tab = (active: boolean) =>
    `rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-brand text-brand-contrast" : "border border-border bg-surface text-foreground hover:bg-surface-hover"}`;
  const query = (params: { ver?: string; revendedor?: string }) => {
    const q = new URLSearchParams();
    if (params.ver) q.set("ver", params.ver);
    if (params.revendedor) q.set("revendedor", params.revendedor);
    const s = q.toString();
    return s ? `/expositores/fechamentos?${s}` : "/expositores/fechamentos";
  };

  return (
    <div>
      <PageHeader
        title="Fechamentos de caixa"
        description="Cópia de cada caixa fechado pelos representantes no portal, com os meios de pagamento e as vendas. Conferir só tira o aviso — não mexe no acerto."
        actions={
          <Link
            href="/expositores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Para conferir"
          value={String(pending.length)}
          hint={`${formatBRL(sum("total"))} vendidos nesses caixas`}
          tone={pending.length > 0 ? "negative" : "default"}
        />
        <StatCard
          label="Cartão na máquina Eficaz BR"
          value={formatBRL(sum("debitTotal") + sum("creditTotal"))}
          hint={`Débito ${formatBRL(sum("debitTotal"))} · crédito ${formatBRL(sum("creditTotal"))} (a conferir)`}
        />
        <StatCard label="Pix (a conferir)" value={formatBRL(sum("pixTotal"))} />
        <StatCard label="Dinheiro (a conferir)" value={formatBRL(sum("cashTotal"))} />
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Link href={query({ revendedor })} className={tab(onlyPending)}>
            Para conferir ({pending.length})
          </Link>
          <Link href={query({ ver: "todos", revendedor })} className={tab(!onlyPending)}>
            Todos
          </Link>
          {resellers.length > 1 && (
            <span className="ml-auto flex flex-wrap gap-2">
              <Link href={query({ ver })} className={tab(!revendedor)}>
                Todos os representantes
              </Link>
              {resellers.map((r) => (
                <Link key={r.id} href={query({ ver, revendedor: r.id })} className={tab(revendedor === r.id)}>
                  {r.name}
                </Link>
              ))}
            </span>
          )}
        </div>
        <CashClosingList
          closings={closings}
          emptyText={onlyPending ? "Tudo conferido. Nenhum fechamento novo." : "Nenhum fechamento de caixa ainda."}
        />
      </Card>
    </div>
  );
}
