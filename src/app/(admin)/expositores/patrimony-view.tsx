import Link from "next/link";
import { CircleCheck, CircleX, HandCoins, Minus, Package, Tag, TriangleAlert, Truck, type LucideIcon } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { getPatrimony, LimitLevel } from "@/modules/finance/patrimony";
import { SectionTitle, StatTile } from "../dashboard/dashboard-ui";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "./labels";

const LEVELS: Record<LimitLevel, { label: string; variant: BadgeVariant; icon: LucideIcon }> = {
  NONE: { label: "Sem limite definido", variant: "neutral", icon: Minus },
  OK: { label: "Dentro do limite", variant: "success", icon: CircleCheck },
  NEAR: { label: "Perto do limite", variant: "warning", icon: TriangleAlert },
  OVER: { label: "Acima do limite", variant: "danger", icon: CircleX },
};

/** Patrimônio da Eficaz BR que está com cada pessoa. Custo, venda e a receber nunca somados entre si. */
export function PatrimonyView({ data, basePath }: { data: Awaited<ReturnType<typeof getPatrimony>>; basePath: string }) {
  const { totals, rows, unassigned } = data;
  return (
    <>
      <section aria-label="Totais" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Mercadoria com eles (custo)" value={formatBRL(totals.cost)} tone="blue" icon={Package}>
          <p className="mt-1 text-xs text-text-secondary">{totals.units} un.</p>
        </StatTile>
        <StatTile label="A caminho (custo)" value={formatBRL(totals.transitCost)} tone="amber" icon={Truck}>
          <p className="mt-1 text-xs text-text-secondary">{totals.transitUnits} un. sem confirmação</p>
        </StatTile>
        <StatTile label="A receber deles" value={formatBRL(totals.toReceive)} tone="green" icon={HandCoins}>
          <p className="mt-1 text-xs text-text-secondary">A pagar a eles: {formatBRL(totals.toPay)}</p>
        </StatTile>
        <StatTile label="Se vender tudo (preço de venda)" value={formatBRL(totals.retail)} tone="violet" icon={Tag}>
          <p className="mt-1 text-xs text-text-secondary">Potencial, ainda não é dinheiro</p>
        </StatTile>
      </section>
      {totals.missingCost > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
          {totals.missingCost} item(ns) sem custo cadastrado: o valor a custo está incompleto.
        </p>
      )}
      <Card>
        <SectionTitle icon={Package}>Por pessoa</SectionTitle>
        {rows.length === 0 && !unassigned && <p className="text-sm text-text-secondary">Ninguém cadastrado ainda.</p>}
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {rows.map((r) => {
            const level = LEVELS[r.level];
            return (
              <li key={r.id} className="rounded-xl border border-border bg-surface-elevated p-4 text-sm">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <Link href={`${basePath}/${r.id}`} className="inline-flex min-h-11 items-center font-bold text-foreground underline underline-offset-4">
                    {r.code ? `${r.name} · ${r.code}` : r.name}
                  </Link>
                  <span className="flex flex-wrap gap-1">
                    {r.status !== "ACTIVE" && <Badge variant={RESELLER_STATUS_BADGE[r.status]}>{RESELLER_STATUS_LABELS[r.status]}</Badge>}
                    <Badge variant={level.variant}>
                      <level.icon aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />
                      {level.label}
                    </Badge>
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                  <Value label="Mercadoria (custo)" value={formatBRL(r.cost)} />
                  <Value label="A caminho (custo)" value={formatBRL(r.transitCost)} />
                  <Value label={r.toPay > 0 ? "A loja paga a ele" : "Falta repassar"} value={formatBRL(r.toPay > 0 ? r.toPay : r.toReceive)} />
                  <Value label="Se vender tudo" value={formatBRL(r.retail)} />
                  <Value label="Limite usado (repasse)" value={r.limit === null ? formatBRL(r.used) : `${formatBRL(r.used)} de ${formatBRL(r.limit)}`} />
                  <Value label="Ainda pode levar" value={r.available === null ? "Sem limite" : formatBRL(r.available)} />
                </dl>
              </li>
            );
          })}
        </ul>
        {unassigned && (
          <p className="mt-3 text-sm text-foreground">
            Em expositores sem representante: {unassigned.units} un., {formatBRL(unassigned.cost)} a custo.
          </p>
        )}
      </Card>
    </>
  );
}

function Value({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="font-semibold tabular-nums text-foreground">{value}</dd>
    </div>
  );
}
