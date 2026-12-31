import { ArrowDownLeft, ArrowUpRight, CreditCard, History, PencilLine, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageBrMobileMoney } from "@/lib/permissions";
import { currentMonthStartISO, formatBRL, formatDateTime, monthRange } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getMachineTotals } from "@/modules/br-mobile/results-service";
import { getDisplayCashOverview } from "@/modules/displays/display-cash-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { DisplayCashEntryForm } from "../../expositores/caixa/entry-form";
import { BackLink } from "../../expositores/section-ui";
import { createMobileCashEntryAction } from "../actions";
import { PAYMENT_LABELS } from "../labels";
import { NoBrMobilePermission } from "../ui";

export default async function MobileCashPage() {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return <NoBrMobilePermission />;
  const month = monthRange(currentMonthStartISO());
  const [cash, machine] = await Promise.all([getDisplayCashOverview(user.tenantId, month, { channel: "MOBILE" }), getMachineTotals(user.tenantId, month)]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Caixa dos Motoboys"
        description="Separado do caixa da loja e do Caixa dos Expositores. Sempre aberto."
        actions={<BackLink href="/br-mobile" />}
      />
      <section aria-label="Resumo do caixa" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Dinheiro no caixa agora" value={formatBRL(cash.balance)} tone="green" icon={Wallet} />
        <StatTile label="Dinheiro que entrou no mês" value={formatBRL(cash.monthIn)} tone="blue" icon={ArrowDownLeft}>
          <p className="mt-1 text-xs text-text-secondary">E {formatBRL(cash.monthOther)} em Pix dos motoboys</p>
        </StatTile>
        <StatTile label="Dinheiro que saiu no mês" value={formatBRL(cash.monthOut)} tone="amber" icon={ArrowUpRight}>
          <p className="mt-1 text-xs text-text-secondary">E {formatBRL(cash.monthOtherOut)} em Pix para eles</p>
        </StatTile>
        <StatTile label="Maquininha no mês" value={formatBRL(machine.checked)} tone="violet" icon={CreditCard}>
          <p className="mt-1 text-xs text-text-secondary">Conferido, na conta da loja. Falta conferir {formatBRL(machine.unchecked)}</p>
        </StatTile>
      </section>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="self-start">
          <SectionTitle icon={PencilLine}>Retirar ou colocar dinheiro</SectionTitle>
          <DisplayCashEntryForm action={createMobileCashEntryAction} />
        </Card>
        <Card className="lg:col-span-2">
          <SectionTitle icon={History}>Histórico</SectionTitle>
          {cash.entries.length === 0 ? (
            <p className="text-sm text-text-secondary">Nada ainda. Quando você fizer um acerto, aparece aqui.</p>
          ) : (
            <ul className="divide-y divide-border">
              {cash.entries.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-foreground">{entry.description}</p>
                    <p className="text-xs text-text-secondary">
                      {entry.type === "IN" ? "Entrada" : "Saída"} · {PAYMENT_LABELS[entry.paymentMethod] ?? entry.paymentMethod} ·{" "}
                      {formatDateTime(entry.createdAt)} · {entry.userName}
                    </p>
                  </div>
                  <span className={clsx("shrink-0 font-semibold tabular-nums", entry.type === "IN" ? "text-success" : "text-danger")}>
                    {entry.type === "IN" ? "+" : "−"} {formatBRL(entry.amount)}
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
