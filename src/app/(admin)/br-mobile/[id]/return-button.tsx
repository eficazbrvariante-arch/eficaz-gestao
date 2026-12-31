"use client";

import { useState, useTransition } from "react";
import { useRequestKey } from "@/lib/use-request-key";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { returnFromBackpackAction } from "../actions";

const BUTTON =
  "min-h-11 rounded-lg border border-border bg-surface-elevated px-3 text-sm font-semibold text-foreground hover:bg-surface-hover disabled:opacity-50";

export function ReturnButton({ resellerId, productId, name, max }: { resellerId: string; productId: string; name: string; max: number }) {
  const showToast = useToast();
  const { key, renew } = useRequestKey();
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  if (!open) {
    return (
      <button type="button" className={BUTTON} onClick={() => setOpen(true)} aria-label={`Devolver ${name} à loja`}>
        Devolver à loja
      </button>
    );
  }

  function submit() {
    const value = Number(quantity);
    if (!Number.isInteger(value) || value < 1 || value > max) return setError(`Informe de 1 a ${max}.`);
    startTransition(async () => {
      const result = await returnFromBackpackAction(resellerId, productId, value, key);
      setError(result.error);
      if (result.success) {
        renew();
        showToast(result.success);
        setOpen(false);
        setQuantity("1");
      }
    });
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Input
          type="number"
          min={1}
          max={max}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          aria-label={`Quantidade de ${name} para devolver`}
          className="w-20"
        />
        <button type="button" className={BUTTON} onClick={submit} disabled={isPending}>
          {isPending ? "Salvando..." : "Confirmar"}
        </button>
        <button type="button" className={BUTTON} onClick={() => setOpen(false)} disabled={isPending}>
          Voltar
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  );
}
