"use client";

import { useState, useTransition } from "react";
import { Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MachineRates } from "@/modules/finance/profitability";
import { EditPanel, useEditPanel } from "./edit-panel";
import { setMachineRatesAction } from "./rates-actions";

const FIELDS = [
  ["pix", "Pix"],
  ["debit", "Débito"],
  ["credit", "Crédito"],
] as const;

/** Taxas da maquininha usadas para estimar o resultado. */
export function MachineRatesButton({ rates }: { rates: MachineRates }) {
  return (
    <EditPanel
      title="Taxas da maquininha"
      description="Usadas só para estimar o resultado. A taxa é da Eficaz BR e nunca sai do ganho de quem vendeu."
      label="Taxas"
      icon={<Percent aria-hidden="true" className="h-4 w-4" />}
    >
      <RatesForm rates={rates} />
    </EditPanel>
  );
}

function RatesForm({ rates }: { rates: MachineRates }) {
  const panelSaved = useEditPanel();
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map(([key]) => [key, rates[key] === null ? "" : String(rates[key]).replace(".", ",")])));
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    const parse = (text: string) => (text.trim() === "" ? null : Number(text.replace(",", ".")));
    const input = { pix: parse(values.pix), debit: parse(values.debit), credit: parse(values.credit) };
    if (Object.values(input).some((value) => value !== null && !Number.isFinite(value))) return setError("Use só números, ex.: 1,99.");
    startTransition(async () => {
      const result = await setMachineRatesAction(input);
      setError(result.error);
      if (result.success) panelSaved?.({ message: result.success });
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {FIELDS.map(([key, label]) => (
          <div key={key}>
            <Label htmlFor={`rate-${key}`}>{label} (%)</Label>
            <Input
              id={`rate-${key}`}
              inputMode="decimal"
              placeholder="Não sei"
              value={values[key]}
              onChange={(e) => setValues((all) => ({ ...all, [key]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      <p className="text-sm text-text-secondary">Deixe vazio se não souber: a tela avisa que falta a taxa. Se for grátis, escreva 0.</p>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-12" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : "Salvar taxas"}
      </Button>
    </div>
  );
}
