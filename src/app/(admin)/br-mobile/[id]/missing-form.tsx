"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { resolveMissingAction } from "../actions";

/** A loja decide o que houve com a mercadoria que faltou no envio. */
export function MissingForm({ shipmentId, missing }: { shipmentId: string; missing: number }) {
  const showToast = useToast();
  const [resolution, setResolution] = useState<"" | "STOCK" | "LOSS">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    if (!resolution) return setError("Escolha o que aconteceu.");
    startTransition(async () => {
      const result = await resolveMissingAction(shipmentId, { resolution, note });
      setError(result.error);
      if (result.success) showToast(result.success);
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-warning/50 bg-warning/10 p-3">
      <p className="font-semibold text-foreground">Faltaram {missing} un. O que aconteceu?</p>
      <div>
        <Label htmlFor={`missing-${shipmentId}`}>Decisão</Label>
        <Select id={`missing-${shipmentId}`} value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)}>
          <option value="">Escolha</option>
          <option value="STOCK">Estava na loja: volta para o estoque</option>
          <option value="LOSS">Sumiu ou estragou: perda da loja</option>
        </Select>
      </div>
      <div>
        <Label htmlFor={`missing-note-${shipmentId}`}>Explique</Label>
        <Input id={`missing-note-${shipmentId}`} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-11" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : "Resolver falta"}
      </Button>
    </div>
  );
}
