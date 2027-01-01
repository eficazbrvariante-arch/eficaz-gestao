"use client";

import { useState, useTransition } from "react";
import { formatBRL } from "@/lib/format";
import { editSaleCreditAction } from "./actions";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";

/**
 * "Editar" no extrato de crédito, só na linha de crédito gerado pelo
 * cancelamento de uma venda — só o Admin vê (ver `canManageFiado`).
 * Ex.: cancelaram a venda inteira quando era só um item; o Admin corrige o
 * crédito para o valor certo (ou R$ 0,00 para tirar tudo).
 */
export function EditSaleCreditButton({
  movementId,
  saleNumber,
  grantedAmount,
}: {
  movementId: string;
  saleNumber: number;
  grantedAmount: number;
}) {
  const [open, setOpen] = useState(false);
  const [newAmount, setNewAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function handleSave() {
    setError(undefined);
    const value = Number(newAmount.replace(",", "."));
    startTransition(async () => {
      const result = await editSaleCreditAction(movementId, { newAmount: value, reason });
      if (result?.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      setNewAmount("");
      setReason("");
      setDone(`Crédito da venda #${saleNumber} corrigido para ${formatBRL(value)}.`);
    });
  }

  if (!open) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={() => {
            setDone(undefined);
            setOpen(true);
          }}
          className="min-h-9 rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
        >
          Editar
        </button>
        {done && <p className="text-xs text-emerald-700">{done}</p>}
      </div>
    );
  }

  return (
    <div className="min-w-56 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-left">
      <p className="text-xs text-slate-600">
        Crédito gerado pela venda #{saleNumber}: {formatBRL(grantedAmount)}. Digite o valor certo
        (R$ 0,00 tira todo o crédito desta venda).
      </p>
      <FormBanner message={error} variant="error" />
      <div>
        <Label htmlFor={`credit-amount-${movementId}`}>Novo valor (R$)</Label>
        <Input
          id={`credit-amount-${movementId}`}
          inputMode="decimal"
          value={newAmount}
          onChange={(e) => setNewAmount(e.target.value)}
          placeholder="0,00"
        />
      </div>
      <div>
        <Label htmlFor={`credit-reason-${movementId}`}>Motivo</Label>
        <Input
          id={`credit-reason-${movementId}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Ex.: era para cancelar só um item"
        />
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          onClick={handleSave}
          disabled={isPending || newAmount.trim() === "" || reason.trim().length < 3}
          fullWidth={false}
          className="px-4"
        >
          {isPending ? "Salvando..." : "Salvar"}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setOpen(false);
            setError(undefined);
          }}
          disabled={isPending}
          fullWidth={false}
          className="px-4"
        >
          Cancelar
        </Button>
      </div>
    </div>
  );
}
