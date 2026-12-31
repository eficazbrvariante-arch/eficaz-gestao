"use client";

import { useState, useTransition } from "react";
import { CircleCheck, PackageOpen } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { QuantityStepper } from "./quantity-stepper";
import { confirmShipmentAction, reportShipmentProblemAction } from "./actions";

type Item = { productId: string; name: string; quantity: number };

export function ShipmentCard({ id, units, items }: { id: string; units: number; items: Item[] }) {
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState("");
  const [arrived, setArrived] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.productId, i.quantity])));
  const missing = items.reduce((acc, i) => acc + i.quantity - arrived[i.productId], 0);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const run = (action: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      setError(undefined);
      try {
        setError((await action()).error);
      } catch {
        setError("Sem internet agora. Tente de novo.");
      }
    });

  return (
    <section className="rounded-2xl border-2 border-brand bg-surface p-5">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <PackageOpen aria-hidden="true" className="h-6 w-6 text-brand" />
        Mercadoria para você: {units} un.
      </h2>
      <p className="mt-1 text-sm text-text-secondary">Conte antes de confirmar. Depois ela fica no seu nome.</p>
      <ul className="my-4 space-y-2">
        {items.map((i) => (
          <li key={i.productId} className="flex items-center gap-3 rounded-xl bg-surface-elevated px-3 py-2">
            <span className="text-2xl font-black tabular-nums text-brand">{i.quantity}</span>
            <span className="font-semibold">{i.name}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mb-3 rounded-xl border border-danger/60 bg-danger/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {reporting ? (
        <div className="space-y-3">
          <fieldset>
            <legend className="font-semibold">Quantos chegaram bons?</legend>
            <p className="text-sm text-text-secondary">O que chegou já entra na sua mochila. O que faltou fica com a loja.</p>
            <ul className="mt-2 space-y-2">
              {items.map((i) => (
                <li key={i.productId} className="flex items-center justify-between gap-2 rounded-xl bg-surface-elevated px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-semibold">{i.name}</span>
                    <span className="block text-sm text-text-secondary">Enviados: {i.quantity}</span>
                  </span>
                  <QuantityStepper
                    name={i.name}
                    value={arrived[i.productId]}
                    max={i.quantity}
                    onChange={(value) => setArrived((all) => ({ ...all, [i.productId]: value }))}
                  />
                </li>
              ))}
            </ul>
            <p aria-live="polite" className="mt-2 font-semibold">
              {missing === 0 ? "Diminua o que faltou ou veio estragado." : `Faltou: ${missing} un.`}
            </p>
          </fieldset>
          <label htmlFor={`note-${id}`} className="block font-semibold">
            O que veio diferente?
          </label>
          <Textarea id={`note-${id}`} rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <button
            type="button"
            disabled={isPending || missing === 0 || note.trim().length < 3}
            onClick={() => run(() => reportShipmentProblemAction(id, note, arrived))}
            className="min-h-14 w-full rounded-xl bg-warning px-4 text-base font-bold text-brand-contrast disabled:opacity-50"
          >
            {isPending ? "Avisando..." : "Avisar a loja"}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setReporting(false)}
            className="min-h-12 w-full rounded-xl border border-border px-4 font-semibold"
          >
            Voltar
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <button
            type="button"
            disabled={isPending}
            onClick={() => run(() => confirmShipmentAction(id))}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 text-lg font-bold text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
          >
            <CircleCheck aria-hidden="true" className="h-6 w-6" />
            {isPending ? "Confirmando..." : "Recebi tudo certo"}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setReporting(true)}
            className="min-h-12 w-full rounded-xl border border-border px-4 font-semibold"
          >
            Veio diferente
          </button>
        </div>
      )}
    </section>
  );
}
