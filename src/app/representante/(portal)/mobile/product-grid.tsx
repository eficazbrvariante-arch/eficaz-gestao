"use client";

import { useState, type ReactNode } from "react";
import { Minus, Search } from "lucide-react";
import { clsx } from "@/lib/clsx";

type Tile = { id: string; name: string; imageUrl: string | null };

const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
/** Com poucos produtos na tela, a busca só ocupa espaço. */
const SEARCH_FROM = 7;

/**
 * Grade de produtos com foto, no mesmo jeito do PDV do representante: tocar no
 * produto coloca um, o botão de menos tira. Sem `onChange`, é só para olhar.
 */
export function ProductGrid<T extends Tile>({
  products,
  quantities = {},
  max,
  onChange,
  children,
}: {
  products: T[];
  quantities?: Record<string, number>;
  max?: (product: T) => number;
  onChange?: (id: string, quantity: number) => void;
  /** Preço, estoque e o que mais aparece embaixo do nome. */
  children: (product: T) => ReactNode;
}) {
  const [term, setTerm] = useState("");
  const words = normalize(term).split(/\s+/).filter(Boolean);
  const shown = products.filter((p) => words.every((word) => normalize(p.name).includes(word)));

  return (
    <div className="space-y-3">
      {products.length >= SEARCH_FROM && (
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-text-secondary" />
          <input
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Buscar produto"
            aria-label="Buscar produto"
            autoComplete="off"
            className="min-h-12 w-full rounded-xl border border-border bg-surface pl-12 pr-4 text-base text-foreground"
          />
        </div>
      )}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(145px,1fr))] gap-3">
        {shown.map((p) => {
          const quantity = quantities[p.id] ?? 0;
          const full = quantity >= (max?.(p) ?? 0);
          const content = (
            <>
              <span className="mb-2 flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl bg-white">
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
                  <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-contain" />
                ) : (
                  <span className="text-sm text-neutral-500">sem foto</span>
                )}
              </span>
              <span className="line-clamp-3 flex-1 text-sm font-bold leading-tight">{p.name}</span>
              <span className="mt-1 block">{children(p)}</span>
            </>
          );
          return (
            <li
              key={p.id}
              className={clsx("relative flex flex-col rounded-2xl border-2 bg-surface", quantity > 0 ? "border-brand" : "border-border")}
            >
              {onChange ? (
                <>
                  <button
                    type="button"
                    // `aria-disabled`: no limite, o foco continua aqui e o leitor de tela avisa.
                    aria-disabled={full}
                    onClick={() => !full && onChange(p.id, quantity + 1)}
                    className={clsx("flex flex-1 flex-col rounded-2xl p-3 text-left", full ? "cursor-not-allowed" : "hover:bg-surface-hover")}
                  >
                    {content}
                  </button>
                  {quantity > 0 && (
                    <>
                      <span aria-live="polite" className="pointer-events-none absolute right-2 top-2 flex h-11 min-w-11 items-center justify-center rounded-full bg-brand px-2 text-xl font-black tabular-nums text-brand-contrast shadow">
                        {quantity}
                        <span className="sr-only"> un. de {p.name}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onChange(p.id, quantity - 1)}
                        aria-label={`Tirar um ${p.name}`}
                        className="absolute left-2 top-2 flex h-11 w-11 items-center justify-center rounded-full border-2 border-brand bg-background text-foreground shadow"
                      >
                        <Minus aria-hidden="true" className="h-5 w-5" />
                      </button>
                    </>
                  )}
                </>
              ) : (
                <div className="flex flex-1 flex-col p-3">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p className="rounded-2xl border border-border bg-surface p-4 text-text-secondary">Nenhum produto encontrado.</p>}
    </div>
  );
}
