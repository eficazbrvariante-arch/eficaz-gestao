import Link from "next/link";
import { Backpack, ChartColumn, ChevronRight, HandCoins, PackagePlus, Plus, Receipt, ShieldCheck, Tag, TriangleAlert, Truck, UserCheck, Users, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canEditBrMobile, canManageBrMobile, canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getMobileActivity, getOpenBalances } from "@/modules/br-mobile/mobile-sales-service";
import { listCatalogCategories, listMobileResellers } from "@/modules/br-mobile/mobile-service";
import { SectionTitle, StatTile } from "../dashboard/dashboard-ui";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "../expositores/labels";
import { NoBrMobilePermission, PersonPhoto } from "./ui";

type Row = Awaited<ReturnType<typeof listMobileResellers>>[number];
const sum = (rows: Row[], key: "backpack" | "transit", field: "units" | "value") => rows.reduce((acc, r) => acc + r[key][field], 0);

export default async function BrMobilePage() {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return <NoBrMobilePermission />;
  const canEdit = canEditBrMobile(user.role);
  const [rows, categories, activity] = await Promise.all([
    listMobileResellers(user.tenantId),
    listCatalogCategories(user.tenantId),
    getMobileActivity(user.tenantId),
  ]);
  const requests = activity.requestsFrom.length;
  const seesMoney = canManageBrMobileMoney(user.role);
  const balances = seesMoney ? await getOpenBalances(user.tenantId, rows.map((r) => r.id)) : null;
  const dues = [...(balances?.values() ?? [])].map((b) => b.due);
  const toReceive = dues.reduce((acc, due) => acc + Math.max(0, due), 0);
  const toPay = dues.reduce((acc, due) => acc + Math.max(0, -due), 0);
  const active = rows.filter((r) => r.status === "ACTIVE").length;
  const problems = rows.reduce((acc, r) => acc + r.problems, 0);
  const catalogSize = categories.filter((c) => c.mobileCatalog).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="BR Mobile — Motoboys"
        description="A loja que vai até você."
        actions={
          canEdit && (
            <>
              {seesMoney && (
                <>
                  <Link href="/br-mobile/resultados" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover">
                    <ChartColumn aria-hidden="true" className="h-4 w-4" />
                    Resultados
                  </Link>
                  <Link href="/br-mobile/patrimonio" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover">
                    <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                    Patrimônio
                  </Link>
                  <Link href="/br-mobile/caixa" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover">
                    <Wallet aria-hidden="true" className="h-4 w-4" />
                    Caixa dos Motoboys
                  </Link>
                </>
              )}
              <Link
                href="/br-mobile/catalogo"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover"
              >
                <Tag aria-hidden="true" className="h-4 w-4" />
                Catálogo
              </Link>
              <Link
                href="/br-mobile/novo"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                Novo motoboy
              </Link>
            </>
          )
        }
      />

      {catalogSize === 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
          <span>
            Nenhuma categoria no catálogo ainda, então não dá para enviar mercadoria.{" "}
            {canEdit ? (
              <Link href="/br-mobile/catalogo" className="font-semibold underline">
                Escolher as categorias
              </Link>
            ) : (
              "Peça ao Administrador para escolher."
            )}
          </span>
        </p>
      )}

      <section aria-label="Resumo" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Vendas hoje" value={seesMoney ? formatBRL(activity.today.total) : activity.today.sales} tone="green" icon={Receipt}>
          <p className="mt-1 text-xs text-text-secondary">
            {seesMoney ? `${activity.today.sales} hoje · ${formatBRL(activity.month.total)} no mês` : `${activity.month.sales} no mês`}
          </p>
        </StatTile>
        {balances && (
          <StatTile label="A receber deles" value={formatBRL(toReceive)} tone={toReceive > 0 ? "amber" : "teal"} icon={HandCoins}>
            <p className="mt-1 text-xs text-text-secondary">A pagar a eles: {formatBRL(toPay)}</p>
          </StatTile>
        )}
        <StatTile label="Pedidos de reposição" value={requests} tone={requests > 0 ? "amber" : "teal"} icon={PackagePlus}>
          <p className="mt-1 text-xs text-text-secondary">{requests > 0 ? "Aguardando você" : "Nenhum em aberto"}</p>
        </StatTile>
        <StatTile label="Motoboys ativos" value={active} tone="green" icon={UserCheck}>
          <p className="mt-1 text-xs text-text-secondary">
            {rows.length} no total · {rows.length - active} fora de atividade
          </p>
        </StatTile>
        <StatTile label="Nas mochilas" value={formatBRL(sum(rows, "backpack", "value"))} tone="blue" icon={Backpack}>
          <p className="mt-1 text-xs text-text-secondary">{sum(rows, "backpack", "units")} un. · preço de venda</p>
        </StatTile>
        <StatTile label="A caminho" value={formatBRL(sum(rows, "transit", "value"))} tone="amber" icon={Truck}>
          <p className="mt-1 text-xs text-text-secondary">{sum(rows, "transit", "units")} un. sem confirmação</p>
        </StatTile>
        <StatTile label="Envios com problema" value={problems} tone={problems > 0 ? "red" : "teal"} icon={TriangleAlert}>
          <p className="mt-1 text-xs text-text-secondary">{problems > 0 ? "Precisa de você" : "Tudo certo"}</p>
        </StatTile>
      </section>

      <Card>
        <SectionTitle icon={Users}>Motoboys</SectionTitle>
        {rows.length === 0 ? (
          <p className="text-sm text-text-secondary">Nenhum motoboy cadastrado ainda.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/br-mobile/${r.id}`}
                  className={clsx(
                    "flex min-h-20 items-center gap-3 rounded-xl border bg-surface-elevated p-3 hover:bg-surface-hover",
                    r.problems > 0 ? "border-danger/60" : "border-border hover:border-border-active"
                  )}
                >
                  <PersonPhoto url={r.photoUrl} name={r.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-foreground">{r.name}</span>
                    <span className="block truncate text-sm text-text-secondary">
                      {r.mobileCode} · {r.addressCity}
                    </span>
                    <span className="block text-sm text-foreground">
                      Mochila: {r.backpack.units} un. · {formatBRL(r.backpack.value)}
                    </span>
                    <DueText due={balances?.get(r.id)?.due ?? 0} />
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.status !== "ACTIVE" && <Badge variant={RESELLER_STATUS_BADGE[r.status]}>{RESELLER_STATUS_LABELS[r.status]}</Badge>}
                      {!r.portalEnabled && <Badge variant="warning">Sem acesso liberado</Badge>}
                      {activity.requestsFrom.includes(r.id) && <Badge variant="warning">Pediu reposição</Badge>}
                      {r.waiting > 0 && <Badge variant="warning">{r.waiting} a confirmar</Badge>}
                      {r.problems > 0 && <Badge variant="danger">{r.problems} com problema</Badge>}
                    </span>
                  </span>
                  <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0 text-text-secondary" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function DueText({ due }: { due: number }) {
  if (due === 0) return null;
  return (
    <span className="block text-sm font-semibold text-foreground">
      {due > 0 ? "Entrega à loja" : "A loja paga"}: {formatBRL(Math.abs(due))}
    </span>
  );
}
