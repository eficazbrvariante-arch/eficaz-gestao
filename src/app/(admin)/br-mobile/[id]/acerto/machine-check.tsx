"use client";

import { useState, useTransition } from "react";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { useToast } from "@/components/ui/toast";
import { Input } from "@/components/ui/input";
import { confirmMachineSalesAction, markMachineMissingAction } from "../../actions";
import { ReasonPanel } from "@/components/admin/reason-panel";

type Sale = { id: string; number: number; when: string; method: string; total: number; items: string };

/** Passo 1 do acerto: achar cada Pix e cartão na maquininha da loja. */
export function MachineCheck({ resellerId, sales }: { resellerId: string; sales: Sale[] }) {
  const showToast = useToast();
  const [references, setReferences] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const total = sales.reduce((acc, s) => acc + s.total, 0);

  const run = (action: () => Promise<{ error?: string; success?: string }>) =>
    startTransition(async () => {
      const result = await action();
      setError(result.error);
      if (result.success) showToast(result.success);
    });

  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground">
        Abra o extrato da maquininha e procure cada venda pelo valor e pelo horário. Não use foto de comprovante.
      </p>
      <FormBanner message={error} variant="error" />
      <ul className="divide-y divide-border text-sm">
        {sales.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold tabular-nums text-foreground">{formatBRL(s.total)}</span>
              <span className="block text-foreground">
                {s.method} · {s.when}
              </span>
              <span className="block text-xs text-text-secondary">
                nº {s.number} · {s.items}
              </span>
            </span>
            <span className="flex w-full flex-wrap items-end gap-2">
              <Input
                aria-label={`Número do pagamento da venda nº ${s.number} (se quiser)`}
                placeholder="NSU ou código do Pix (se quiser)"
                maxLength={64}
                className="min-h-11 min-w-0 flex-1 basis-48"
                value={references[s.id] ?? ""}
                onChange={(e) => setReferences((all) => ({ ...all, [s.id]: e.target.value }))}
              />
              <Button
                type="button"
                variant="secondary"
                fullWidth={false}
                className="min-h-11"
                disabled={isPending}
                onClick={() => run(() => confirmMachineSalesAction(resellerId, [s.id], references[s.id]))}
              >
                Caiu
              </Button>
              <ReasonPanel
                label="Não caiu"
                warning={`A venda nº ${s.number} passa para dinheiro e ele vai ter que entregar ${formatBRL(s.total)}. A forma original (${s.method}) fica guardada.`}
                confirmLabel="Não caiu, passar para dinheiro"
                disabled={isPending}
                action={({ reason }) => markMachineMissingAction(resellerId, s.id, reason)}
              />
            </span>
          </li>
        ))}
      </ul>
      {sales.length > 1 && (
        <Button
          type="button"
          variant="brand"
          className="min-h-12"
          disabled={isPending}
          onClick={() => {
            if (window.confirm(`Você achou as ${sales.length} vendas na maquininha, somando ${formatBRL(total)}?`)) {
              run(() => confirmMachineSalesAction(resellerId, sales.map((s) => s.id)));
            }
          }}
        >
          Todas caíram ({formatBRL(total)})
        </Button>
      )}
    </div>
  );
}
