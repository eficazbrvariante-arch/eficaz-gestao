import { ArrowDownLeft, ArrowUpRight, History, PencilLine, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { currentMonthStartISO, formatBRL, formatDateTime, monthRange } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDisplayCashOverview, hasDisplayCashAccess } from "@/modules/displays/display-cash-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { BackLink } from "../section-ui";
import { DisplayCashEntryForm } from "./entry-form";

export default async function CaixaExpositoresPage() {
  const user = await requireUser();
  if (!(await hasDisplayCashAccess(user))) {
    return (
      <Card className="text-sm text-text-secondary">
        Você não tem acesso ao Caixa dos Expositores. Quem libera é o Administrador, em Usuários.
      </Card>
    );
  }
  const { balance, monthIn, monthOut, entries } = await getDisplayCashOverview(
    user.tenantId,
    monthRange(currentMonthStartISO())
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Caixa dos Expositores"
        description="Só o dinheiro em espécie recebido dos expositores. Separado do caixa da loja e sempre aberto."
        actions={<BackLink />}
      />

      <section aria-label="Resumo do caixa" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <div className="col-span-2 grid md:col-span-1">
          <StatTile label="Dinheiro no caixa agora" value={formatBRL(balance)} tone="green" icon={Wallet} />
        </div>
        <StatTile label="Entrou no mês" value={formatBRL(monthIn)} tone="blue" icon={ArrowDownLeft} />
        <StatTile label="Saiu no mês" value={formatBRL(monthOut)} tone="amber" icon={ArrowUpRight} />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="self-start">
          <SectionTitle icon={PencilLine}>Retirar ou colocar dinheiro</SectionTitle>
          <DisplayCashEntryForm />
        </Card>

        <Card className="lg:col-span-2">
          <SectionTitle icon={History}>Histórico</SectionTitle>
          {entries.length === 0 ? (
            <p className="text-sm text-text-secondary">
              Nada ainda. Quando você receber um acerto em dinheiro, ele aparece aqui.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {entries.map((entry) => (
                <li key={entry.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-foreground">{entry.description}</p>
                    <p className="text-xs text-text-secondary">
                      {entry.type === "IN" ? "Entrada" : "Retirada"} · {formatDateTime(entry.createdAt)} ·{" "}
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
