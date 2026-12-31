"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "@/lib/clsx";
import { periodShortcuts } from "./period";
import type { Period } from "@/modules/reports/report-service";

const TABS = [
  { label: "Vendas", href: "/relatorios" },
  { label: "Produtos", href: "/relatorios/produtos" },
  { label: "Caixa", href: "/relatorios/caixa" },
];

/** Abas dos relatórios, preservando o período selecionado ao trocar de aba. */
export function ReportTabs({ period }: { period: Period }) {
  const pathname = usePathname();
  const query = `?de=${period.from}&ate=${period.to}`;

  return (
    <div className="mb-4 flex gap-2 border-b border-border">
      {TABS.map((tab) => {
        const isActive = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={`${tab.href}${query}`}
            className={clsx(
              "border-b-2 px-3 py-2 text-sm font-medium",
              isActive
                ? "border-foreground text-foreground"
                : "border-transparent text-text-secondary hover:text-foreground"
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * Evento disparado quando as datas digitadas no `PeriodPicker` ficam
 * diferentes do período aplicado (ainda sem clicar em "Aplicar"). Quem age
 * sobre o período da tela escuta pra não agir num período diferente do que a
 * pessoa está vendo nos campos (ex.: `CommissionPaymentPanel` — pagamento de
 * comissão já saiu do período antigo por isso).
 */
export const PERIOD_PICKER_DIRTY_EVENT = "period-picker:dirty";

export function PeriodPicker({
  period,
  extraParams,
  themed = false,
}: {
  period: Period;
  /** Usa as cores do tema escuro (telas já no visual novo). */
  themed?: boolean;
  /** Outros parâmetros da URL (ex.: busca) a preservar ao aplicar o período. */
  extraParams?: Record<string, string | undefined>;
}) {
  const pathname = usePathname();
  const inputClass = clsx(
    "rounded-md border px-3 py-1.5 text-sm",
    themed ? "min-h-11 border-border bg-surface-elevated text-foreground [color-scheme:dark]" : "border-slate-300"
  );
  const labelClass = clsx("mb-1 block text-xs font-medium", themed ? "text-foreground" : "text-slate-900");

  function notifyDirty(form: HTMLFormElement | null) {
    if (!form) return;
    const data = new FormData(form);
    const dirty = data.get("de") !== period.from || data.get("ate") !== period.to;
    window.dispatchEvent(new CustomEvent(PERIOD_PICKER_DIRTY_EVENT, { detail: dirty }));
  }
  const shortcuts = periodShortcuts();
  const extraQuery = Object.entries(extraParams ?? {})
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value!)}`)
    .join("&");

  return (
    <div
      className={clsx(
        "rounded-xl border p-4 shadow-sm",
        themed ? "border-border bg-surface" : "mb-6 border-slate-200 bg-white"
      )}
    >
      <div className="flex flex-wrap items-end gap-4">
        <form className="flex flex-wrap items-end gap-3" onChange={(e) => notifyDirty(e.currentTarget)}>
          {Object.entries(extraParams ?? {})
            .filter(([, value]) => value)
            .map(([key, value]) => (
              <input key={key} type="hidden" name={key} value={value} />
            ))}
          <div>
            <label htmlFor="de" className={labelClass}>
              Data inicial
            </label>
            <input
              type="date"
              id="de"
              name="de"
              defaultValue={period.from}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="ate" className={labelClass}>
              Data final
            </label>
            <input
              type="date"
              id="ate"
              name="ate"
              defaultValue={period.to}
              className={inputClass}
            />
          </div>
          <button
            type="submit"
            className={clsx(
              "rounded-md px-4 py-1.5 text-sm font-medium",
              themed
                ? "min-h-11 bg-brand text-brand-contrast hover:bg-brand-hover"
                : "bg-slate-900 text-white hover:bg-slate-800"
            )}
          >
            Aplicar
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {shortcuts.map((shortcut) => {
            const isActive = period.from === shortcut.from && period.to === shortcut.to;
            return (
              <Link
                key={shortcut.label}
                href={`${pathname}?de=${shortcut.from}&ate=${shortcut.to}${extraQuery ? `&${extraQuery}` : ""}`}
                className={clsx(
                  "rounded-full px-3 py-1.5 text-xs",
                  themed && "inline-flex min-h-11 items-center border px-4 font-semibold",
                  themed
                    ? isActive
                      ? "border-brand bg-brand text-brand-contrast"
                      : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
                    : isActive
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 text-slate-800 hover:bg-slate-50"
                )}
              >
                {shortcut.label}
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Botão de exportação, que carrega o relatório e o período atuais. */
export function ExportButton({ report, period }: { report: string; period: Period }) {
  return (
    <Link
      href={`/relatorios/exportar?relatorio=${report}&de=${period.from}&ate=${period.to}`}
      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
    >
      Exportar CSV
    </Link>
  );
}
