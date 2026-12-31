"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { payDisplayCommissionAction } from "../actions";
import { PAYMENT_LABELS } from "../labels";

/** Paga ao expositor o que a Eficaz BR deve a ele; sai do Caixa dos Expositores. */
export function PayCommissionForm({ displayId, amount, pendingSales }: { displayId: string; amount: number; pendingSales: number }) {
  const router = useRouter();
  const [method, setMethod] = useState("CASH");
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function submit() {
    const how = method === "CASH" ? "em dinheiro" : "por Pix";
    if (!window.confirm(`Pagar ${formatBRL(amount)} de comissão ${how}? Sai do Caixa dos Expositores.`)) return;
    setFeedback({});
    startTransition(async () => {
      try {
        const result = await payDisplayCommissionAction(displayId, { paymentMethod: method, amount });
        setFeedback(result);
        if (result.success) router.refresh();
      } catch {
        setFeedback({ error: "A conexão falhou. Atualize a página e confira o valor antes de tentar de novo." });
      }
    });
  }

  if (amount <= 0 && !feedback.success) return null;

  return (
    <div className="mt-4 border-t border-border pt-4">
      <h4 className="mb-2 text-sm font-semibold text-foreground">Comissão do expositor</h4>
      <div aria-live="polite">
        <FormBanner message={feedback.error} variant="error" />
        <FormBanner message={feedback.success} variant="success" />
      </div>
      {amount > 0 && (
        <>
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="commission-method">Pagar com</Label>
              <Select id="commission-method" value={method} onChange={(e) => setMethod(e.target.value)} className="min-h-11" disabled={isPending}>
                {["CASH", "PIX"].map((value) => (
                  <option key={value} value={value}>
                    {PAYMENT_LABELS[value]}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="button" variant="brand" className="min-h-11" onClick={submit} disabled={isPending}>
              {isPending ? "Registrando..." : `Pagar comissão de ${formatBRL(amount)}`}
            </Button>
          </div>
          <p className="mt-2 text-sm text-text-secondary">
            Use no dia do acerto. Se ele vender mais até lá, o valor muda sozinho.
            {pendingSales > 0 && " As vendas sem acerto são acertadas junto."}
          </p>
        </>
      )}
    </div>
  );
}
