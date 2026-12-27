"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { setResellerPinAction } from "./actions";
import { useEditPanel } from "./edit-panel";

/**
 * PIN que protege o administrativo do portal (ganhos, repasses, acertos). O
 * PDV de atendimento não pede PIN. A loja cria ou troca — por exemplo quando o
 * revendedor esquece; ele também pode trocar no próprio portal.
 */
export function PortalPinForm({ resellerId, hasPin }: { resellerId: string; hasPin: boolean }) {
  const panelSaved = useEditPanel();
  const [pin, setPin] = useState("");
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function save() {
    setFeedback({});
    startTransition(async () => {
      const result = await setResellerPinAction(resellerId, pin);
      setFeedback(result);
      if (result.success) {
        setPin("");
        panelSaved?.({ message: result.success });
      }
    });
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <p className="mb-3 text-sm text-text-secondary">
        {hasPin
          ? "O revendedor já tem PIN. Digite um novo só se precisar trocar (ex.: ele esqueceu)."
          : "Sem PIN ainda — no primeiro acesso ao administrativo, o revendedor cria o dele com a senha do portal. Ou defina aqui."}
      </p>
      <Label htmlFor="portal-pin">{hasPin ? "Novo PIN" : "PIN"} (4 a 6 números)</Label>
      <div className="flex gap-2">
        <Input
          id="portal-pin"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
        />
        <Button type="button" variant="brand" fullWidth={false} onClick={save} disabled={isPending || pin.length < 4}>
          {isPending ? "..." : "Salvar"}
        </Button>
      </div>
    </div>
  );
}
