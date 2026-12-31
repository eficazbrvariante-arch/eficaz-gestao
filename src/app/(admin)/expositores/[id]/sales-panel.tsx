"use client";

import { useState } from "react";
import { Banknote, CalendarRange, CreditCard, QrCode, Wallet, type LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { formatBRL, formatISODate } from "@/lib/format";
import { ShareBar } from "@/components/admin/stat-card";
import { PeriodForm } from "@/components/admin/period-filter";
import type { PeriodSales } from "@/modules/displays/sales-periods";
import { PAYMENT_LABELS } from "../labels";

const PAYMENT_ICONS: Record<string, LucideIcon> = {
  CASH: Banknote,
  PIX: QrCode,
  DEBIT: CreditCard,
  CREDIT: CreditCard,
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Quanto o expositor vendeu no período escolhido e como o cliente pagou. */
export function SalesPanel({ periods, custom }: { periods: PeriodSales[]; custom: PeriodSales | null }) {
  const today = periods[0].to;
  /** 0 = período escolhido por data. */
  const [days, setDays] = useState(custom ? 0 : periods[0].days);
  const choosing = days === 0;
  const period = choosing ? custom : (periods.find((p) => p.days === days) ?? periods[0]);

  return (
    <div>
      <div role="group" aria-label="Período das vendas" className="grid grid-cols-3 gap-2">
        {periods.map((p) => (
          <button
            key={p.days}
            type="button"
            aria-pressed={p.days === days}
            onClick={() => setDays(p.days)}
            className={clsx(
              "min-h-11 rounded-lg border text-sm font-semibold",
              p.days === days
                ? "border-brand bg-brand text-brand-contrast"
                : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
            )}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={choosing}
          aria-expanded={choosing}
          onClick={() => setDays(0)}
          className={clsx(
            "col-span-3 flex min-h-11 items-center justify-center gap-2 rounded-lg border text-sm font-semibold",
            choosing
              ? "border-brand bg-brand text-brand-contrast"
              : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
          )}
        >
          <CalendarRange aria-hidden="true" className="h-4 w-4" />
          Selecionar período
        </button>
      </div>

      {choosing && (
        <div className="mt-3">
          <PeriodForm period={custom} today={today} />
        </div>
      )}

      {!period ? (
        <p className="mt-4 text-sm text-text-secondary">Escolha as duas datas e toque em “Aplicar”.</p>
      ) : (
        <div aria-live="polite">
          <p className="mt-4 text-3xl font-bold tabular-nums text-foreground">{formatBRL(period.total)}</p>
          <p className="text-sm text-text-secondary">
            {plural(period.sales, "venda", "vendas")} · {plural(period.items, "item", "itens")} ·{" "}
            {period.from === period.to
              ? formatISODate(period.to)
              : `de ${formatISODate(period.from)} até ${formatISODate(period.to)}`}
          </p>

          <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {period.payments.map(({ method, total, sales }) => {
              const Icon = PAYMENT_ICONS[method] ?? Wallet;
              return (
                <li key={method} className="rounded-xl border border-border bg-surface-elevated p-3">
                  <div className="mb-2 flex items-center gap-3">
                    <Icon
                      aria-hidden="true"
                      className={clsx("h-6 w-6 shrink-0", sales > 0 ? "text-brand" : "text-text-secondary")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-foreground">
                        {PAYMENT_LABELS[method] ?? "Outra forma"}
                      </span>
                      <span className="block text-xs text-text-secondary">{plural(sales, "venda", "vendas")}</span>
                    </span>
                    <span className="shrink-0 text-lg font-bold tabular-nums text-foreground">{formatBRL(total)}</span>
                  </div>
                  <ShareBar value={total} max={period.total} />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="mt-3 text-xs text-text-secondary">
        Conta só as vendas registradas no portal pelo representante. Vendas canceladas ficam de fora.
      </p>
    </div>
  );
}
