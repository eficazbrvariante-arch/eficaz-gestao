"use client";

import { useState, useTransition } from "react";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { parseMoneyInput } from "@/modules/displays/transfer";
import { settleMobileAction } from "../../actions";

/** Passo 2 do acerto: registrar o que trocou de mão. */
export function SettleForm({ resellerId, due, pixKey }: { resellerId: string; due: number; pixKey: string | null }) {
  const showToast = useToast();
  const size = Math.abs(due);
  const paying = due < 0;
  const [amount, setAmount] = useState(size.toFixed(2).replace(".", ","));
  const [method, setMethod] = useState<"CASH" | "PIX">(paying ? "PIX" : "CASH");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const value = size === 0 ? 0 : parseMoneyInput(amount);
  const rest = value === null ? 0 : Math.round((size - value) * 100) / 100;

  function submit() {
    if (value === null || (size > 0 && value <= 0)) return setError("Informe o valor.");
    if (rest < 0) return setError(`O valor passa do que falta acertar (${formatBRL(size)}).`);
    const what = size === 0 ? "Fechar esta conta zerada?" : paying ? `Você já pagou ${formatBRL(value)} a ele?` : `Você já recebeu ${formatBRL(value)} dele?`;
    if (!window.confirm(`${what} O acerto não pode ser desfeito.`)) return;
    setError(undefined);
    startTransition(async () => {
      const result = await settleMobileAction(resellerId, { expectedDue: due, amount: value, paymentMethod: method, notes });
      setError(result.error);
      if (result.success) showToast(result.success);
    });
  }

  return (
    <div className="space-y-4">
      {size > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="settle-amount">{paying ? "Quanto você pagou (R$)" : "Quanto você recebeu (R$)"}</Label>
            <Input id="settle-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="settle-method">Como</Label>
            <Select id="settle-method" value={method} onChange={(e) => setMethod(e.target.value as "CASH" | "PIX")}>
              <option value="CASH">Dinheiro</option>
              <option value="PIX">Pix</option>
            </Select>
          </div>
        </div>
      )}
      {paying && method === "PIX" && (
        <p className="text-sm text-foreground">
          Chave Pix dele: <strong className="break-all">{pixKey || "não cadastrada"}</strong>
        </p>
      )}
      {rest > 0 && (
        <p className="rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-foreground">
          {paying ? "A loja fica devendo" : "Ele fica devendo"} <strong>{formatBRL(rest)}</strong>. Entra no próximo acerto.
        </p>
      )}
      <div>
        <Label htmlFor="settle-notes">Observação (se quiser)</Label>
        <Input id="settle-notes" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-12 text-base" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : size === 0 ? "Fechar conta zerada" : paying ? "Já paguei, fazer o acerto" : "Já recebi, fazer o acerto"}
      </Button>
    </div>
  );
}
