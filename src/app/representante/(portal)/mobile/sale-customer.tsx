"use client";

import { useState, useTransition } from "react";
import { UserRound, UserRoundPlus } from "lucide-react";
import { findMobileCustomerAction, setSaleCustomerAction } from "./actions";
import { CustomerForm } from "./customer-form";

/**
 * Depois da venda: se o cliente quiser, entra na lista do motoboy e esta
 * compra fica no nome dele. Telefone já cadastrado só liga a compra.
 */
export function SaleCustomer({
  saleId,
  firstName,
  onChange,
}: {
  saleId: string;
  firstName: string | null;
  onChange?: (firstName: string | null) => void;
}) {
  const [step, setStep] = useState<"closed" | "phone" | "form">("closed");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  /** Devolve o texto do erro, se houver. */
  async function link(customerId: string | null) {
    const result = await setSaleCustomerAction(saleId, customerId);
    if (result.error) return result.error;
    setStep("closed");
    setPhone("");
    onChange?.(result.firstName ?? null);
  }

  const run = (work: () => Promise<string | undefined>) => {
    setError(undefined);
    startTransition(async () => {
      try {
        setError(await work());
      } catch {
        setError("Sem internet agora. Tente de novo.");
      }
    });
  };

  const alert = error && (
    <p role="alert" className="rounded-xl border border-danger/60 bg-danger/10 p-3">
      {error}
    </p>
  );

  if (firstName) {
    return (
      <div className="space-y-3 rounded-2xl border border-brand/60 bg-brand/10 p-4">
        <div className="flex items-center gap-3">
          <UserRound aria-hidden="true" className="h-6 w-6 shrink-0 text-brand" />
          <p className="min-w-0 flex-1">
            Compra no nome de <strong>{firstName}</strong>
          </p>
          <button
            type="button"
            disabled={isPending}
            onClick={() => run(() => link(null))}
            className="min-h-11 rounded-xl border border-border px-4 font-semibold"
          >
            Tirar
          </button>
        </div>
        {alert}
      </div>
    );
  }

  if (step === "closed") {
    return (
      <button
        type="button"
        onClick={() => setStep("phone")}
        className="flex min-h-16 w-full items-center gap-3 rounded-2xl border-2 border-brand bg-surface px-4 text-left hover:bg-surface-hover"
      >
        <UserRoundPlus aria-hidden="true" className="h-6 w-6 shrink-0 text-brand" />
        <span>
          <span className="block text-lg font-bold">Cadastrar cliente</span>
          <span className="block text-sm text-text-secondary">Pergunte se ele quer. É opcional.</span>
        </span>
      </button>
    );
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-surface p-4">
      <h2 className="text-lg font-bold">{step === "phone" ? "Telefone do cliente" : "Cliente novo"}</h2>
      {step === "phone" ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              const result = await findMobileCustomerAction(phone);
              if (result.error) return result.error;
              if (result.customer) return link(result.customer.id);
              setStep("form");
            });
          }}
        >
          <input
            type="tel"
            inputMode="tel"
            autoFocus
            autoComplete="off"
            aria-label="Telefone do cliente com DDD"
            placeholder="(11) 98765-4321"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="min-h-14 w-full rounded-xl border border-border bg-background px-4 text-lg text-foreground"
          />
          {alert}
          <button
            type="submit"
            disabled={isPending || phone.replace(/\D/g, "").length < 10}
            className="min-h-14 w-full rounded-2xl bg-brand px-4 text-lg font-bold text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
          >
            {isPending ? "Procurando..." : "Continuar"}
          </button>
        </form>
      ) : (
        <CustomerForm
          initial={{ name: "", phone, birthDay: null, birthMonth: null, instagram: null, acceptsWhatsapp: false, acceptsPromotions: false }}
          submitLabel="Cadastrar cliente"
          onSaved={(customer) => link(customer.id)}
        />
      )}
      <button
        type="button"
        disabled={isPending}
        onClick={() => {
          setStep("closed");
          setError(undefined);
        }}
        className="min-h-12 w-full rounded-xl border border-border px-4 font-semibold"
      >
        Agora não
      </button>
    </section>
  );
}
