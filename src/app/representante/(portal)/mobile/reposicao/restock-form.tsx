"use client";

import { useState, useTransition } from "react";
import { Textarea } from "@/components/ui/textarea";
import type { RestockProduct } from "@/modules/br-mobile/mobile-service";
import { requestRestockAction } from "../actions";
import { ProductGrid } from "../product-grid";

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
      <ProductGrid
        products={products}
        quantities={quantities}
        max={() => 99}
        onChange={(id, value) => setQuantities((q) => ({ ...q, [id]: value }))}
      >
        {(p) => (
          <>
            <span className="block text-sm text-text-secondary">Você tem {p.mine}</span>
            {!p.available && <span className="block text-sm font-semibold text-warning">Em falta na loja</span>}
          </>
        )}
      </ProductGrid>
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
