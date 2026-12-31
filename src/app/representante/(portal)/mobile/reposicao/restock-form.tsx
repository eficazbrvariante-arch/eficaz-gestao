"use client";

import { useState, useTransition } from "react";
import { Textarea } from "@/components/ui/textarea";
import type { RestockProduct } from "@/modules/br-mobile/mobile-service";
import { requestRestockAction } from "../actions";
import { QuantityStepper } from "../quantity-stepper";

export function RestockForm({ products }: { products: (RestockProduct & { mine: number })[] }) {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const items = products.flatMap((p) => (quantities[p.id] ? [{ productId: p.id, quantity: quantities[p.id] }] : []));
  const units = items.reduce((acc, i) => acc + i.quantity, 0);

  if (products.length === 0) {
    return <p className="rounded-2xl border border-border bg-surface p-5">Nenhum produto liberado ainda. Fale com a loja.</p>;
  }

  const send = () =>
    startTransition(async () => {
      try {
        setError((await requestRestockAction({ items, notes })).error);
      } catch {
        setError("Sem internet agora. Tente de novo.");
      }
    });

  return (
    <div className="space-y-4">
      <p>Escolha o que você precisa. A loja confere e manda para a sua mochila.</p>
      <ul className="space-y-3">
        {products.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
            {p.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
              <img src={p.imageUrl} alt="" className="h-14 w-14 shrink-0 rounded-xl bg-white object-contain" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-bold leading-tight">{p.name}</p>
              <p className="text-sm text-text-secondary">Você tem {p.mine}</p>
              {!p.available && <p className="text-sm font-semibold text-warning">Em falta na loja</p>}
            </div>
            <QuantityStepper
              name={p.name}
              value={quantities[p.id] ?? 0}
              max={99}
              onChange={(value) => setQuantities((q) => ({ ...q, [p.id]: value }))}
            />
          </li>
        ))}
      </ul>
      <div>
        <label htmlFor="restock-notes" className="mb-1 block font-semibold">
          Recado para a loja (se quiser)
        </label>
        <Textarea id="restock-notes" rows={2} maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      {error && (
        <p role="alert" className="rounded-2xl border border-danger/60 bg-danger/10 p-4">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={units === 0 || isPending}
        onClick={send}
        className="min-h-16 w-full rounded-2xl bg-brand px-4 text-lg font-bold text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
      >
        {isPending ? "Enviando..." : units === 0 ? "Escolha os produtos" : `Pedir ${units} un. para a loja`}
      </button>
    </div>
  );
}
