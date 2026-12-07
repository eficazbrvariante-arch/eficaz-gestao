"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CUSTOMER_CONSENT_TEXT } from "@/lib/validations/display";
import { deleteCustomerAction, updateCustomerAction } from "../../../../actions";

const MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

type Customer = {
  id: string;
  name: string;
  phone: string;
  birthDay: number | null;
  birthMonth: number | null;
  instagram: string | null;
  acceptsWhatsapp: boolean;
  acceptsPromotions: boolean;
};

export function CustomerEditForm({ customer }: { customer: Customer }) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: customer.name,
    phone: customer.phone,
    birthDay: customer.birthDay ? String(customer.birthDay) : "",
    birthMonth: customer.birthMonth ? String(customer.birthMonth) : "",
    instagram: customer.instagram ?? "",
    acceptsWhatsapp: customer.acceptsWhatsapp,
    acceptsPromotions: customer.acceptsPromotions,
    consent: false,
  });
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function save() {
    setMessage({});
    startTransition(async () => {
      const result = await updateCustomerAction(customer.id, {
        name: form.name,
        phone: form.phone,
        birthDay: form.birthDay ? Number(form.birthDay) : null,
        birthMonth: form.birthMonth ? Number(form.birthMonth) : null,
        instagram: form.instagram || null,
        acceptsWhatsapp: form.acceptsWhatsapp,
        acceptsPromotions: form.acceptsPromotions,
        consent: form.consent as true,
      });
      setMessage(result);
      if (result.success) {
        setForm((f) => ({ ...f, consent: false }));
        router.refresh();
      }
    });
  }

  function remove() {
    if (!window.confirm(`Excluir ${customer.name}? Os dados pessoais são apagados; as vendas continuam no histórico, sem o nome.`)) {
      return;
    }
    startTransition(async () => {
      const result = await deleteCustomerAction(customer.id);
      if (result.error) return setMessage(result);
      router.push("/representante/admin/clientes");
    });
  }

  const input = "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base";

  return (
    <div className="space-y-2">
      <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} aria-label="Nome" className={input} />
      <input
        inputMode="tel"
        value={form.phone}
        onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
        aria-label="Telefone"
        className={input}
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
          placeholder="@instagram"
          aria-label="Instagram"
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
      <label className="flex items-start gap-2 rounded-lg bg-neutral-50 p-2 text-xs text-neutral-600">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={form.consent}
          onChange={(e) => setForm((f) => ({ ...f, consent: e.target.checked }))}
        />
        {CUSTOMER_CONSENT_TEXT}
      </label>
      {message.error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{message.error}</p>}
      {message.success && <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{message.success}</p>}
      <button
        type="button"
        onClick={save}
        disabled={isPending || !form.consent}
        className="w-full rounded-xl bg-green-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50"
      >
        {isPending ? "Salvando..." : "Salvar alterações"}
      </button>
      <button
        type="button"
        onClick={remove}
        disabled={isPending}
        className="w-full rounded-xl border border-red-300 px-4 py-2 text-sm font-medium text-red-700"
      >
        Excluir cliente (a pedido dele)
      </button>
    </div>
  );
}
