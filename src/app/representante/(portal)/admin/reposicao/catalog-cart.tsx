"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import type { PortalCatalogItem } from "@/modules/reseller-portal/portal-service";
import { createRestockRequestAction } from "../../../actions";

export type PortalRestockSuggestion = { productId: string; name: string; suggested: number; reason: string };

export function CatalogCart({
  catalog,
  displays,
  defaultDisplayId,
  suggestions = {},
}: {
  catalog: PortalCatalogItem[];
  displays: { id: string; label: string }[];
  defaultDisplayId: string;
  /** Reposição sugerida por expositor (giro + mínimo); só entra no pedido se o representante adicionar. */
  suggestions?: Record<string, PortalRestockSuggestion[]>;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [displayId, setDisplayId] = useState(defaultDisplayId);
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? catalog.filter((p) => p.name.toLowerCase().includes(q)) : catalog;
  }, [catalog, query]);
  const byId = useMemo(() => new Map(catalog.map((p) => [p.id, p])), [catalog]);
  const lines = Object.entries(cart).filter(([, qty]) => qty > 0);
  const total = lines.reduce((acc, [id, qty]) => acc + qty * (byId.get(id)?.price ?? 0), 0);

  const displaySuggestions = (suggestions[displayId] ?? []).filter((s) => s.suggested > 0 && byId.has(s.productId));

  function addSuggestions() {
    setFeedback({});
    setCart((c) => {
      const next = { ...c };
      for (const s of displaySuggestions) next[s.productId] = Math.max(next[s.productId] ?? 0, s.suggested);
      return next;
    });
  }

  function setQty(id: string, qty: number) {
    setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(999, qty)) }));
  }

  function submit() {
    setFeedback({});
    startTransition(async () => {
      const result = await createRestockRequestAction({
        displayId,
        notes,
        items: lines.map(([productId, quantity]) => ({ productId, quantity })),
      });
      setFeedback(result);
      if (result.success) {
        setCart({});
        setNotes("");
        router.refresh();
      }
    });
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        {displaySuggestions.length > 0 && (
          <div className="mb-4 rounded-2xl border border-sky-200 bg-sky-50 p-4">
            <p className="mb-1 text-sm font-semibold text-sky-900">
              Sugeridos para {displays.find((d) => d.id === displayId)?.label ?? "o expositor"}
            </p>
            <p className="mb-2 text-xs text-sky-800">
              Pelo que vendeu nos últimos 30 dias e pelo mínimo combinado. Confira antes de enviar.
            </p>
            <ul className="mb-3 space-y-1 text-sm">
              {displaySuggestions.map((s) => (
                <li key={s.productId} className="flex justify-between gap-2">
                  <span className="text-slate-800">
                    {s.suggested}x {s.name}
                    {s.reason && <span className="block text-xs text-slate-500">{s.reason}</span>}
                  </span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={addSuggestions}
              className="rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-800"
            >
              Adicionar sugeridos ao pedido
            </button>
          </div>
        )}
        <Input
          placeholder="Buscar produto..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mb-4"
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {filtered.map((p) => {
            const qty = cart[p.id] ?? 0;
            return (
              <div key={p.id} className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
                <div className="mb-2 flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-slate-100">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imageUrl} alt={p.name} className="h-full w-full object-contain" loading="lazy" />
                  ) : (
                    <span className="text-xs text-slate-400">sem foto</span>
                  )}
                </div>
                <p className="line-clamp-2 flex-1 text-sm text-slate-900">{p.name}</p>
                <p className="mt-1 font-semibold text-neutral-900">{formatBRL(p.price)}</p>
                <p className="text-xs text-slate-500">Repasse {formatBRL(p.transferPrice)}</p>
                <p className="text-xs font-semibold text-green-700">Seu ganho {formatBRL(p.gain)}</p>
                {!p.available && <p className="text-xs text-amber-600">Sem estoque na loja agora</p>}
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQty(p.id, qty - 1)}
                    className="h-8 w-8 rounded-md border border-slate-300 text-slate-700 disabled:opacity-40"
                    disabled={qty === 0}
                    aria-label={`Diminuir ${p.name}`}
                  >
                    −
                  </button>
                  <span className="w-8 text-center text-sm font-medium">{qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty(p.id, qty + 1)}
                    className="h-8 w-8 rounded-md bg-green-600 text-white hover:bg-green-700"
                    aria-label={`Aumentar ${p.name}`}
                  >
                    +
                  </button>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && <p className="col-span-full text-sm text-slate-500">Nenhum produto encontrado.</p>}
        </div>
      </div>

      <aside className="h-fit rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:sticky lg:top-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Pedido de reposição</h2>
        <FormBanner message={feedback.error} variant="error" />
        <FormBanner message={feedback.success} variant="success" />
        {lines.length === 0 ? (
          <p className="mb-3 text-sm text-slate-500">Use o + nos produtos para montar o pedido.</p>
        ) : (
          <ul className="mb-3 space-y-1 text-sm">
            {lines.map(([id, qty]) => (
              <li key={id} className="flex justify-between gap-2">
                <span className="text-slate-700">
                  {qty}x {byId.get(id)?.name}
                </span>
                <span className="text-slate-500">{formatBRL(qty * (byId.get(id)?.price ?? 0))}</span>
              </li>
            ))}
            <li className="flex justify-between border-t border-slate-200 pt-1 font-semibold">
              <span>Total</span>
              <span>{formatBRL(total)}</span>
            </li>
          </ul>
        )}
        {displays.length > 1 && (
          <div className="mb-3">
            <label htmlFor="display" className="mb-1 block text-sm text-slate-600">
              Para qual expositor
            </label>
            <Select id="display" value={displayId} onChange={(e) => setDisplayId(e.target.value)}>
              {displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div className="mb-3">
          <label htmlFor="notes" className="mb-1 block text-sm text-slate-600">
            Observação (opcional)
          </label>
          <Input id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </div>
        <Button type="button" variant="brand" onClick={submit} disabled={isPending || lines.length === 0}>
          {isPending ? "Enviando..." : "Enviar pedido"}
        </Button>
        <p className="mt-2 text-xs text-slate-500">
          O pedido vai para a loja, que separa e repõe o expositor na próxima visita. Os valores são os combinados com
          você.
        </p>
      </aside>
    </div>
  );
}
