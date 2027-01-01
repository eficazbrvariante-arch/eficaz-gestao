"use client";

import { useState, useTransition } from "react";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { restoreSaleAction } from "../actions";

/** "Desfazer cancelamento", só para o Administrador, na nota cancelada. */
export function RestoreSale({
  saleId,
  total,
  creditBalance,
  canUseCredit,
}: {
  saleId: string;
  total: number;
  creditBalance: number;
  canUseCredit: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [payWith, setPayWith] = useState<"ORIGINAL" | "STORE_CREDIT">("ORIGINAL");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 px-4" onClick={() => setOpen(true)}>
        Desfazer cancelamento
      </Button>
    );
  }

  const options = [
    { value: "ORIGINAL" as const, label: "Voltar com o mesmo pagamento", hint: "A nota volta como foi vendida." },
    ...(canUseCredit
      ? [
          {
            value: "STORE_CREDIT" as const,
            label: `Pagar com o crédito do cliente (${formatBRL(total)})`,
            hint: `O cliente tem ${formatBRL(creditBalance)}. O pagamento antigo sai da nota.`,
          },
        ]
      : []),
  ];

  return (
    <form
      className="max-w-lg space-y-4 rounded-xl border border-border bg-surface p-4 shadow-sm"
      onSubmit={(event) => {
        event.preventDefault();
        setError(undefined);
        startTransition(async () => {
          const result = await restoreSaleAction(saleId, { payWith, reason });
          if (result?.error) setError(result.error);
        });
      }}
    >
      <div>
        <h2 className="text-base font-semibold text-foreground">Desfazer cancelamento</h2>
        <p className="text-sm text-text-secondary">
          A venda volta a valer, e os produtos saem do estoque de novo. Se o cancelamento gerou crédito, ele é retirado.
        </p>
      </div>
      <FormBanner message={error} variant="error" />
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-text-secondary">Como fica o pagamento?</legend>
        {options.map((option) => (
          <label key={option.value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3">
            <input
              type="radio"
              name="payWith"
              className="mt-1 h-4 w-4 accent-brand"
              checked={payWith === option.value}
              onChange={() => setPayWith(option.value)}
            />
            <span className="text-sm">
              <span className="block font-medium text-foreground">{option.label}</span>
              <span className="text-text-secondary">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <Label htmlFor="restore-reason">Motivo</Label>
        <Input
          id="restore-reason"
          value={reason}
          maxLength={200}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Ex.: era para usar o crédito do cliente"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" fullWidth={false} className="min-h-11 px-4" disabled={isPending || reason.trim().length < 3}>
          {isPending ? "Salvando..." : "Confirmar"}
        </Button>
        <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 px-4" disabled={isPending} onClick={() => setOpen(false)}>
          Voltar
        </Button>
      </div>
    </form>
  );
}
