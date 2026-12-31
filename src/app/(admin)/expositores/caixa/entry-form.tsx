"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useRequestKey } from "@/lib/use-request-key";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { parseMoneyInput } from "@/modules/displays/transfer";
import type { DisplayCashEntryInput } from "@/lib/validations/display-cash";

export function DisplayCashEntryForm({
  action,
}: {
  /** Cada caixa manda a sua: Expositores ou Motoboys. */
  action: (input: DisplayCashEntryInput, requestKey?: string) => Promise<{ error?: string; success?: string }>;
}) {
  const router = useRouter();
  const { key, renew } = useRequestKey();
  const [type, setType] = useState<"OUT" | "IN">("OUT");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit() {
    setFeedback(null);
    const value = parseMoneyInput(amount);
    if (!value) {
      setFeedback({ ok: false, text: "Informe o valor." });
      return;
    }
    startTransition(async () => {
      try {
        const result = await action({ type, amount: value, description }, key);
        if (result.error) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        renew();
        setAmount("");
        setDescription("");
        setFeedback({ ok: true, text: result.success ?? "Registrado." });
        router.refresh();
      } catch {
        setFeedback({ ok: false, text: "Sem resposta. Confira a lista antes de tentar de novo." });
      }
    });
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="caixa-tipo">O que fazer</Label>
          <Select id="caixa-tipo" value={type} onChange={(e) => setType(e.target.value as "OUT" | "IN")}>
            <option value="OUT">Retirar dinheiro</option>
            <option value="IN">Colocar dinheiro</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="caixa-valor">Valor (R$)</Label>
          <Input
            id="caixa-valor"
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      </div>
      <div>
        <Label htmlFor="caixa-motivo">Motivo</Label>
        <Input
          id="caixa-motivo"
          maxLength={200}
          placeholder={type === "OUT" ? "Ex.: levei para o banco" : "Ex.: dinheiro que já estava comigo"}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <Button type="submit" variant="brand" className="min-h-11" disabled={isPending}>
        {isPending ? "Registrando..." : type === "OUT" ? "Registrar retirada" : "Registrar entrada"}
      </Button>
      <p role="status" className={feedback?.ok ? "text-sm text-success" : "text-sm text-danger"}>
        {feedback?.text}
      </p>
    </form>
  );
}
