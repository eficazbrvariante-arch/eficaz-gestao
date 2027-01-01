"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { formatBRL } from "@/lib/format";
import { deleteStoreCreditAction, zeroStoreCreditAction } from "./actions";

/** Botão que abre o motivo e só então confirma: mexe no dinheiro do cliente. */
function RemoveCredit({
  id,
  label,
  explanation,
  confirmLabel,
  run,
}: {
  id: string;
  label: string;
  explanation: string;
  confirmLabel: string;
  run: (reason: string) => Promise<{ error?: string } | { success: true }>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-9 rounded-md border border-red-300 px-3 text-sm font-semibold text-red-700 hover:bg-red-50"
      >
        {label}
      </button>
    );
  }

  return (
    <form
      className="w-full min-w-56 max-w-sm space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        setError(undefined);
        startTransition(async () => {
          const result = await run(reason);
          if ("error" in result && result.error) {
            setError(result.error);
            return;
          }
          setOpen(false);
          setReason("");
        });
      }}
    >
      <p className="text-sm text-slate-700">{explanation}</p>
      <FormBanner message={error} variant="error" />
      <div>
        {/* O fundo daqui é claro: a cor do `Label` do tema escuro some. */}
        <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
          Motivo
        </label>
        <Input id={id} value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} placeholder="Ex.: crédito lançado errado" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" fullWidth={false} className="min-h-11 px-4" disabled={isPending || reason.trim().length < 3}>
          {isPending ? "Salvando..." : confirmLabel}
        </Button>
        <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 px-4" disabled={isPending} onClick={() => setOpen(false)}>
          Voltar
        </Button>
      </div>
    </form>
  );
}

/** Zera o saldo e deixa a retirada escrita no extrato. */
export function CancelCreditButton({ customerId, balance }: { customerId: string; balance: number }) {
  return (
    <RemoveCredit
      id="cancel-credit-reason"
      label="Cancelar crédito"
      explanation={`Tira os ${formatBRL(balance)} do cliente. O crédito fica em R$ 0,00 e a retirada aparece no extrato.`}
      confirmLabel="Cancelar crédito"
      run={(reason) => zeroStoreCreditAction(customerId, { reason })}
    />
  );
}

/** Apaga um crédito lançado errado: some do extrato e sai do saldo. */
export function DeleteCreditButton({ movementId, amount }: { movementId: string; amount: number }) {
  return (
    <RemoveCredit
      id={`delete-credit-${movementId}`}
      label="Apagar"
      explanation={`Apaga este crédito de ${formatBRL(amount)} do extrato e tira do saldo. Não dá para desfazer. Só a Auditoria guarda o registro.`}
      confirmLabel="Apagar crédito"
      run={(reason) => deleteStoreCreditAction(movementId, { reason })}
    />
  );
}
