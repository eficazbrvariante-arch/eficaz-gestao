"use client";

import { useState, useTransition } from "react";
import { CUSTOMER_CONSENT_TEXT } from "@/lib/validations/display";
import { saveMobileCustomerAction } from "./actions";

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const INPUT = "min-h-12 w-full rounded-xl border border-border bg-background px-4 text-base text-foreground";

export type CustomerFormValues = {
  name: string;
  phone: string;
  birthDay: number | null;
  birthMonth: number | null;
  instagram: string | null;
  acceptsWhatsapp: boolean;
  acceptsPromotions: boolean;
};

/** Cadastro e edição do cliente do motoboy. Sem `customerId`, cria. */
export function CustomerForm({
  customerId,
  initial,
  submitLabel,
  onSaved,
}: {
  customerId?: string;
  initial: CustomerFormValues;
  submitLabel: string;
  onSaved?: (customer: { id: string; name: string }) => Promise<string | undefined> | void;
}) {
  const [form, setForm] = useState({
    ...initial,
    birthDay: String(initial.birthDay ?? ""),
    birthMonth: String(initial.birthMonth ?? ""),
    instagram: initial.instagram ?? "",
    consent: false,
  });
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [isPending, startTransition] = useTransition();
  const set = (patch: Partial<typeof form>) => {
    setSaved(false);
    setForm((current) => ({ ...current, ...patch }));
  };

  function submit() {
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await saveMobileCustomerAction(customerId ?? null, {
          ...form,
          birthDay: form.birthDay ? Number(form.birthDay) : null,
          birthMonth: form.birthMonth ? Number(form.birthMonth) : null,
          instagram: form.instagram || null,
          consent: form.consent as true,
        });
        if (!result.customer) return setError(result.error ?? "Não foi possível salvar.");
        const problem = await onSaved?.(result.customer);
        if (problem) return setError(problem);
        setSaved(true);
        setForm((current) => ({ ...current, consent: false }));
      } catch {
        setError("Sem internet agora. Tente de novo.");
      }
    });
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block font-semibold">
        Nome
        <input value={form.name} maxLength={80} autoComplete="off" onChange={(e) => set({ name: e.target.value })} className={`mt-1 ${INPUT}`} />
      </label>
      <label className="block font-semibold">
        Telefone com DDD
        <input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={form.phone}
          onChange={(e) => set({ phone: e.target.value })}
          className={`mt-1 ${INPUT}`}
        />
      </label>
      <fieldset>
        <legend className="mb-1 font-semibold">
          Aniversário <span className="font-normal text-text-secondary">(opcional)</span>
        </legend>
        <div className="flex gap-3">
          <select aria-label="Dia do aniversário" value={form.birthDay} onChange={(e) => set({ birthDay: e.target.value })} className={`${INPUT} max-w-28`}>
            <option value="">Dia</option>
            {Array.from({ length: 31 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
          <select aria-label="Mês do aniversário" value={form.birthMonth} onChange={(e) => set({ birthMonth: e.target.value })} className={INPUT}>
            <option value="">Mês</option>
            {MONTHS.map((month, i) => (
              <option key={month} value={i + 1}>
                {month}
              </option>
            ))}
          </select>
        </div>
      </fieldset>
      <label className="block font-semibold">
        Instagram <span className="font-normal text-text-secondary">(opcional)</span>
        <input value={form.instagram} maxLength={40} autoComplete="off" onChange={(e) => set({ instagram: e.target.value })} className={`mt-1 ${INPUT}`} />
      </label>
      {(
        [
          ["acceptsWhatsapp", "Aceita contato pelo WhatsApp"],
          ["acceptsPromotions", "Aceita receber promoções"],
          ["consent", CUSTOMER_CONSENT_TEXT],
        ] as const
      ).map(([key, label]) => (
        <label
          key={key}
          className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2 ${key === "consent" ? "border-brand/60 bg-brand/10 text-sm" : "border-border"}`}
        >
          <input type="checkbox" checked={form[key]} onChange={(e) => set({ [key]: e.target.checked })} className="h-6 w-6 shrink-0 accent-brand" />
          {label}
        </label>
      ))}
      {error && (
        <p role="alert" className="rounded-xl border border-danger/60 bg-danger/10 p-3">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-xl border border-brand/60 bg-brand/10 p-3">
          Cliente salvo.
        </p>
      )}
      <button
        type="submit"
        disabled={isPending || !form.consent || form.name.trim().length < 2}
        className="min-h-14 w-full rounded-2xl bg-brand px-4 text-lg font-bold text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
      >
        {isPending ? "Salvando..." : submitLabel}
      </button>
    </form>
  );
}
