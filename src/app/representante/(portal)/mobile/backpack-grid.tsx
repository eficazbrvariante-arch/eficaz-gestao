"use client";

import { formatBRL } from "@/lib/format";
import { ProductGrid } from "./product-grid";

/** A mochila. No Início vai sem o ganho: o cliente costuma ver esta tela. */
export function BackpackGrid({ items }: { items: { id: string; name: string; imageUrl: string | null; quantity: number; price: number; gain?: number }[] }) {
  return (
    <ProductGrid products={items}>
      {(p) => (
        <>
          <span className="block text-lg font-black tabular-nums">{formatBRL(p.price)}</span>
          {p.gain !== undefined && (
            <span className="block text-sm font-bold text-brand">Você ganha {formatBRL(p.gain)}</span>
          )}
          <span className="block text-sm text-text-secondary">Você tem {p.quantity}</span>
        </>
      )}
    </ProductGrid>
  );
}
