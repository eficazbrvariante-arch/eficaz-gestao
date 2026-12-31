"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, X } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { periodLabel, PERIOD_LIST_LIMIT, type CustomPeriod } from "@/lib/custom-period";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Troca o período na URL sem perder os outros filtros da tela. */
function usePeriodNavigation(drop: string[] = []) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  function go(period: CustomPeriod | null) {
    const query = new URLSearchParams(searchParams);
    for (const name of ["de", "ate", ...drop]) query.delete(name);
    if (period) {
      query.set("de", period.from);
      query.set("ate", period.to);
    }
    const text = query.toString();
    startTransition(() => router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false }));
  }
  return { go, isPending };
}

/** Data inicial, data final e "Aplicar". `today` vem do servidor (dia da loja). */
export function PeriodForm({ period, today, drop }: { period: CustomPeriod | null; today: string; drop?: string[] }) {
  const { go, isPending } = usePeriodNavigation(drop);
  const [from, setFrom] = useState(period?.from ?? today);
  const [to, setTo] = useState(period?.to ?? today);
  const [error, setError] = useState<string>();

  function apply(e: React.FormEvent) {
    e.preventDefault();
    if (!from || !to) return setError("Escolha a data inicial e a data final.");
    if (from > to) return setError("A data inicial precisa ser antes da data final.");
    setError(undefined);
    go({ from, to });
  }

  return (
    <form onSubmit={apply} noValidate className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
      <div>
        <Label htmlFor="periodo-de">Data inicial</Label>
        <Input
          id="periodo-de"
          type="date"
          max={today}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="min-h-11 [color-scheme:dark]"
        />
      </div>
      <div>
        <Label htmlFor="periodo-ate">Data final</Label>
        <Input
          id="periodo-ate"
          type="date"
          max={today}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="min-h-11 [color-scheme:dark]"
        />
      </div>
      <Button type="submit" variant="brand" disabled={isPending} className="min-h-11">
        {isPending ? "Buscando..." : "Aplicar"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger sm:col-span-3">
          {error}
        </p>
      )}
    </form>
  );
}

/** Botão "Selecionar período" que abre as duas datas; com período ativo, mostra qual é e deixa limpar. */
export function PeriodFilter({
  period,
  today,
  drop,
  count,
}: {
  period: CustomPeriod | null;
  today: string;
  drop?: string[];
  /** Linhas que a lista trouxe, para avisar quando bate no limite. */
  count?: number;
}) {
  const { go, isPending } = usePeriodNavigation(drop);
  const [open, setOpen] = useState(false);

  return (
    <div className="max-w-2xl">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={clsx(
            "inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-semibold",
            period
              ? "border-brand bg-brand text-brand-contrast hover:bg-brand-hover"
              : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
          )}
        >
          <CalendarRange aria-hidden="true" className="h-4 w-4" />
          {period ? `Período: ${periodLabel(period)}` : "Selecionar período"}
        </button>
        {period && (
          <button
            type="button"
            disabled={isPending}
            onClick={() => {
              setOpen(false);
              go(null);
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-medium text-text-secondary hover:bg-surface-hover"
          >
            <X aria-hidden="true" className="h-4 w-4" />
            Limpar período
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3">
          <PeriodForm key={period ? `${period.from}${period.to}` : "sem"} period={period} today={today} drop={drop} />
        </div>
      )}
      {period && count !== undefined && count >= PERIOD_LIST_LIMIT && (
        <p className="mt-2 text-sm text-warning">
          Mostrando só os {PERIOD_LIST_LIMIT} mais recentes deste período. Escolha um período menor para ver o resto.
        </p>
      )}
    </div>
  );
}
