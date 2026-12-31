"use client";

import { useState, useTransition } from "react";
import { useRequestKey } from "@/lib/use-request-key";
import type { StockCheckInput } from "@/lib/validations/br-mobile";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useEditPanel } from "../../expositores/edit-panel";
import { saveStockCheckAction } from "../actions";
import { CHECK_REASONS } from "../labels";

type Reason = NonNullable<StockCheckInput["items"][number]["reason"]>;

/** Conta a mochila. Só registra a diferença: a baixa é feita em "Registrar perda" ou numa venda. */
export function StockCheckForm({ resellerId, products }: { resellerId: string; products: { productId: string; name: string; quantity: number }[] }) {
  const panelSaved = useEditPanel();
  const { key } = useRequestKey();
  const [found, setFound] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, Reason>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    if (products.some((p) => !/^\d+$/.test(found[p.productId]?.trim() ?? ""))) return setError("Conte todos os produtos. Se não achou nenhum, escreva 0.");
    setError(undefined);
    startTransition(async () => {
      const result = await saveStockCheckAction(
        resellerId,
        { notes, items: products.map((p) => ({ productId: p.productId, found: Number(found[p.productId]), reason: reasons[p.productId] })) },
        key
      );
      setError(result.error);
      if (result.success) panelSaved?.({ message: result.success });
    });
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border">
        {products.map((p) => {
          const text = found[p.productId]?.trim() ?? "";
          const short = /^\d+$/.test(text) && Number(text) < p.quantity;
          return (
            <li key={p.productId} className="grid grid-cols-[1fr_6rem] items-center gap-3 py-3 text-sm">
              <Label htmlFor={`count-${p.productId}`} className="mb-0">
                <span className="block font-semibold text-foreground">{p.name}</span>
                <span className="block text-text-secondary">No sistema: {p.quantity}</span>
              </Label>
              <Input
                id={`count-${p.productId}`}
                inputMode="numeric"
                placeholder="Contei"
                value={found[p.productId] ?? ""}
                onChange={(e) => setFound((all) => ({ ...all, [p.productId]: e.target.value }))}
              />
              {short && (
                <Select
                  aria-label={`Por que falta ${p.name}`}
                  className="col-span-2"
                  value={reasons[p.productId] ?? "INVESTIGATING"}
                  onChange={(e) => setReasons((all) => ({ ...all, [p.productId]: e.target.value as Reason }))}
                >
                  {Object.entries(CHECK_REASONS)
                    .filter(([value]) => value !== "SURPLUS")
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </Select>
              )}
            </li>
          );
        })}
      </ul>
      <div>
        <Label htmlFor="check-notes">Observação (se quiser)</Label>
        <Input id="check-notes" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <p className="text-sm text-text-secondary">A conferência só registra. Ela não tira nada da mochila nem cobra ninguém.</p>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-12" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : "Salvar conferência"}
      </Button>
    </div>
  );
}
