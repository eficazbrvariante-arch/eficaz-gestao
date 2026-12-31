import { ArrowDownLeft, ArrowUpRight, CreditCard, History, PencilLine, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { currentMonthStartISO, formatBRL, formatDateTime, monthRange, periodRange, todayISO } from "@/lib/format";
import { parseCustomPeriod } from "@/lib/custom-period";
import { PeriodFilter } from "@/components/admin/period-filter";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDisplayCashOverview, hasDisplayCashAccess } from "@/modules/displays/display-cash-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { PAYMENT_LABELS } from "../labels";
import { BackLink } from "../section-ui";
import { createDisplayCashEntryAction } from "./actions";
import { DisplayCashEntryForm } from "./entry-form";

export default async function CaixaExpositoresPage({
  searchParams,
}: {
  searchParams: Promise<{ de?: string; ate?: string }>;
}) {
  const user = await requireUser();
  if (!(await hasDisplayCashAccess(user))) {
    return (
      <Card className="text-sm text-text-secondary">
        Você não tem acesso ao Caixa dos Expositores. Quem libera é o Administrador, em Usuários.
      </Card>
    );
  }
  const { de, ate } = await searchParams;
  const period = parseCustomPeriod(de, ate);
  const when = period ? "no período" : "no mês";
  const { balance, monthIn, monthOut, monthOther, entries } = await getDisplayCashOverview(
    user.tenantId,
    period ? periodRange(period.from, period.to) : monthRange(currentMonthStartISO()),
    { onlyPeriod: !!period }
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Caixa dos Expositores"
        description="Tudo o que você recebe dos expositores. Separado do caixa da loja e sempre aberto."
        actions={<BackLink />}
      />
      <PeriodFilter period={period} today={todayISO()} count={entries.length} />

      <section aria-label="Resumo do caixa" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Dinheiro no caixa agora" value={formatBRL(balance)} tone="green" icon={Wallet} />
        <StatTile label={`Dinheiro que entrou ${when}`} value={formatBRL(monthIn)} tone="blue" icon={ArrowDownLeft} />
        <StatTile label={`Dinheiro que saiu ${when}`} value={formatBRL(monthOut)} tone="amber" icon={ArrowUpRight} />
        <StatTile label={`Pix e cartão ${when}`} value={formatBRL(monthOther)} tone="violet" icon={CreditCard} />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="self-start">
          <SectionTitle icon={PencilLine}>Retirar ou colocar dinheiro</SectionTitle>
          <DisplayCashEntryForm action={createDisplayCashEntryAction} />
        </Card>

        <Card className="lg:col-span-2">
          <SectionTitle icon={History}>Histórico</SectionTitle>
          {entries.length === 0 ? (
            <p className="text-sm text-text-secondary">
              {period ? "Nada neste período." : "Nada ainda. Quando você receber de um expositor, aparece aqui."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {entries.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-foreground">{entry.description}</p>
                    <p className="text-xs text-text-secondary">
                      {entry.type === "IN" ? "Entrada" : "Retirada"} · {PAYMENT_LABELS[entry.paymentMethod] ?? entry.paymentMethod} · {formatDateTime(entry.createdAt)} ·{" "}
                      {entry.userName}
                    </p>
                  </div>
                  <span
                    className={
                      entry.type === "IN"
                        ? "shrink-0 font-semibold tabular-nums text-success"
                        : "shrink-0 font-semibold tabular-nums text-danger"
                    }
                  >
                    {entry.type === "IN" ? "+" : "-"} {formatBRL(entry.amount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
