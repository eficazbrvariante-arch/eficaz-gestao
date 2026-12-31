"use client";

import { useState, useTransition } from "react";
import { clsx } from "@/lib/clsx";

/**
 * Ação que não tem volta: o primeiro toque mostra o que vai acontecer, o
 * segundo faz. Evita toque sem querer no celular.
 */
export function ConfirmButton({
  label,
  question,
  confirmLabel,
  tone = "danger",
  action,
}: {
  label: string;
  question: string;
  confirmLabel: string;
  tone?: "danger" | "brand";
  action: () => Promise<{ error?: string }>;
}) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const run = () =>
    startTransition(async () => {
      try {
        const result = await action();
        setError(result.error);
        if (!result.error) setAsking(false);
      } catch {
        setError("Sem internet agora. Tente de novo.");
      }
    });

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => setAsking(true)}
        className={clsx(
          "min-h-14 w-full rounded-2xl px-4 text-base font-bold",
          tone === "brand" ? "bg-brand text-lg text-brand-contrast hover:bg-brand-hover" : "border border-danger/60 hover:bg-danger/10"
        )}
      >
        {label}
      </button>
    );
  }
  return (
    <div role="group" aria-label={label} className="space-y-3 rounded-2xl border border-warning/60 bg-warning/10 p-4">
      <p>{question}</p>
      {error && (
        <p role="alert" className="font-semibold text-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        autoFocus
        disabled={isPending}
        onClick={run}
        className={clsx(
          "min-h-14 w-full rounded-xl px-4 text-base font-bold disabled:opacity-50",
          tone === "brand" ? "bg-brand text-brand-contrast" : "border-2 border-danger bg-surface"
        )}
      >
        {isPending ? "Aguarde..." : confirmLabel}
      </button>
      <button
        type="button"
        disabled={isPending}
        onClick={() => {
          setAsking(false);
          setError(undefined);
        }}
        className="min-h-12 w-full rounded-xl border border-border bg-surface px-4 font-semibold"
      >
        Voltar
      </button>
    </div>
  );
}
