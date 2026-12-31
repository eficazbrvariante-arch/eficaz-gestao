"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { parseMoneyInput, round2 } from "@/modules/displays/transfer";
import { receiveFromDisplayAction } from "../actions";
import { PAYMENT_LABELS } from "../labels";

/** Receber do expositor: escolhe a forma, escreve o valor e entra no Caixa dos Expositores. */
export function ReceiveForm({
  displayId,
  owed,
  pendingSales,
  maxAmount,
}: {
  displayId: string;
  owed: number;
  pendingSales: number;
  /** Mais do que isto ele não tem para entregar: a dívida mais a comissão. */
  maxAmount: number;
}) {
  const router = useRouter();
  const [method, setMethod] = useState("CASH");
  const [text, setText] = useState("");
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  const amount = text.trim() ? parseMoneyInput(text) : null;
  const tooMuch = amount !== null && amount > maxAmount;
  const valid = amount !== null && amount > 0 && !tooMuch;
  const excess = valid ? round2(amount - owed) : 0;

  function submit() {
    if (!valid) return;
    if (
      excess > 0 &&
      !window.confirm(
        `Receber ${formatBRL(amount)}? Ele deve ${formatBRL(Math.max(0, owed))}. A Eficaz BR fica devendo ${formatBRL(excess)} de comissão a ele.`
      )
    )
      return;
    setFeedback({});
    startTransition(async () => {
      try {
        const result = await receiveFromDisplayAction(displayId, { paymentMethod: method, amount, confirmedBalance: owed });
        setFeedback(result);
        if (result.success) {
          setText("");
          router.refresh();
        }
      } catch {
        setFeedback({ error: "A conexão falhou. Atualize a página e confira o valor antes de tentar de novo." });
      }
    });
  }

  const open = maxAmount > 0 && (owed > 0 || pendingSales > 0);
  if (!open && !feedback.success) return null;

  return (
    <div className="mt-4 border-t border-border pt-4">
      <h4 className="mb-2 text-sm font-semibold text-foreground">Recebimento</h4>
      <div aria-live="polite">
        <FormBanner message={feedback.error} variant="error" />
        <FormBanner message={feedback.success} variant="success" />
      </div>
      {open && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-3">
            <div>
              <Label htmlFor="receive-method">Forma</Label>
              <Select id="receive-method" value={method} onChange={(e) => setMethod(e.target.value)} className="min-h-11" disabled={isPending}>
                {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="receive-amount">Valor recebido (R$)</Label>
              <Input
                id="receive-amount"
                inputMode="decimal"
                autoComplete="off"
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="min-h-11"
                disabled={isPending}
              />
            </div>
            <Button type="submit" variant="brand" className="col-span-2 min-h-11 md:col-span-1" disabled={isPending || !valid}>
              {isPending ? "Registrando..." : valid ? `Receber ${formatBRL(amount)}` : "Receber"}
            </Button>
          </div>
          <p className="mt-2 text-sm text-text-secondary" aria-live="polite">
            {tooMuch
              ? `O valor passa de tudo o que ele vendeu e ainda não entregou (${formatBRL(maxAmount)}).`
              : excess > 0
              ? `Entra tudo no Caixa dos Expositores. A Eficaz BR fica devendo ${formatBRL(excess)} de comissão a ele.`
              : valid && amount < owed
                ? `Ele continua devendo ${formatBRL(round2(owed - amount))}.`
                : "Entra no Caixa dos Expositores."}
          </p>
          {pendingSales > 0 && (
            <p className="mt-1 text-xs text-text-secondary">
              As vendas sem acerto são acertadas junto. A contagem dos produtos continua em “Visita / acerto”.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
