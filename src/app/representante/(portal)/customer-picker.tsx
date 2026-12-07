"use client";

import { useState, useTransition } from "react";
import { UserRound, X } from "lucide-react";
import { CUSTOMER_CONSENT_TEXT } from "@/lib/validations/display";
import { createCustomerAction, findCustomerAction } from "../actions";

export type PickedCustomer = { id: string; name: string };

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

/**
 * Cliente da venda (opcional): busca exata pelo telefone; se não achar,
 * cadastro rápido com consentimento. No atendimento só aparece o nome.
 */
export function CustomerPicker({
  value,
  onChange,
}: {
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string>();
  const [form, setForm] = useState({
    name: "",
    birthDay: "",
    birthMonth: "",
    instagram: "",
    acceptsWhatsapp: true,
    acceptsPromotions: false,
    consent: false,
  });
  const [isPending, startTransition] = useTransition();

  function reset() {
    setPhone("");
    setNotFound(false);
    setError(undefined);
    setForm({ name: "", birthDay: "", birthMonth: "", instagram: "", acceptsWhatsapp: true, acceptsPromotions: false, consent: false });
  }

  function search() {
    setError(undefined);
    startTransition(async () => {
      const result = await findCustomerAction(phone);
      if (result.error) return setError(result.error);
      if (result.customer) {
        onChange(result.customer);
        setOpen(false);
        reset();
      } else {
        setNotFound(true);
      }
    });
  }

  function register() {
    setError(undefined);
    startTransition(async () => {
      const result = await createCustomerAction({
        name: form.name,
        phone,
        birthDay: form.birthDay ? Number(form.birthDay) : null,
        birthMonth: form.birthMonth ? Number(form.birthMonth) : null,
        instagram: form.instagram || null,
        acceptsWhatsapp: form.acceptsWhatsapp,
        acceptsPromotions: form.acceptsPromotions,
        consent: form.consent as true,
      });
      if (result.error || !result.customer) return setError(result.error ?? "Não foi possível cadastrar.");
      onChange(result.customer);
      setOpen(false);
      reset();
    });
  }

  if (value) {
    return (
      <div className="mb-3 flex items-center justify-between rounded-xl bg-green-50 px-3 py-2 text-sm">
        <span className="flex items-center gap-2 font-medium text-green-800">
          <UserRound className="h-4 w-4" />
          Cliente: {value.name}
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="text-neutral-500 hover:text-red-600"
          aria-label="Tirar o cliente da venda"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-3 flex items-center gap-1 text-sm font-medium text-green-700 hover:underline"
      >
        <UserRound className="h-4 w-4" />
        Informar cliente (opcional)
      </button>
    );
  }

  return (
    <div className="mb-3 rounded-xl bg-neutral-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-neutral-800">Cliente (telefone ou WhatsApp)</p>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            reset();
          }}
          className="text-neutral-500"
          aria-label="Fechar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex gap-2">
        <input
          inputMode="tel"
          autoFocus
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setNotFound(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
          placeholder="(11) 98765-4321"
          aria-label="Telefone do cliente"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base"
        />
        <button
          type="button"
          onClick={search}
          disabled={isPending || phone.trim().length < 10}
          className="rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Buscar
        </button>
      </div>

      {notFound && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-neutral-600">Telefone não cadastrado. Cadastre rapidinho:</p>
          <input
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="Nome do cliente"
            aria-label="Nome do cliente"
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base"
          />
          <div className="flex gap-2">
            <select
              value={form.birthDay}
              onChange={(e) => setForm((f) => ({ ...f, birthDay: e.target.value }))}
              aria-label="Dia do aniversário"
              className="rounded-lg border border-neutral-300 bg-white px-2 py-2 text-sm"
            >
              <option value="">Dia</option>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={form.birthMonth}
              onChange={(e) => setForm((f) => ({ ...f, birthMonth: e.target.value }))}
              aria-label="Mês do aniversário"
              className="rounded-lg border border-neutral-300 bg-white px-2 py-2 text-sm"
            >
              <option value="">Mês</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <input
              value={form.instagram}
              onChange={(e) => setForm((f) => ({ ...f, instagram: e.target.value }))}
              placeholder="@instagram (opcional)"
              aria-label="Instagram do cliente"
              className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={form.acceptsWhatsapp}
              onChange={(e) => setForm((f) => ({ ...f, acceptsWhatsapp: e.target.checked }))}
            />
            Aceita contato pelo WhatsApp
          </label>
          <label className="flex items-center gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={form.acceptsPromotions}
              onChange={(e) => setForm((f) => ({ ...f, acceptsPromotions: e.target.checked }))}
            />
            Aceita receber promoções
          </label>
          <label className="flex items-start gap-2 rounded-lg bg-white p-2 text-xs text-neutral-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.consent}
              onChange={(e) => setForm((f) => ({ ...f, consent: e.target.checked }))}
            />
            {CUSTOMER_CONSENT_TEXT}
          </label>
          <button
            type="button"
            onClick={register}
            disabled={isPending || !form.consent || form.name.trim().length < 2}
            className="w-full rounded-lg bg-green-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {isPending ? "Cadastrando..." : "Cadastrar e usar na venda"}
          </button>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
