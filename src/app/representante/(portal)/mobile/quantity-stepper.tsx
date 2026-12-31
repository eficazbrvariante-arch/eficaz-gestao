import { Minus, Plus } from "lucide-react";

const BUTTON =
  "flex h-12 w-12 items-center justify-center rounded-xl border border-border-active bg-surface-elevated disabled:opacity-40";

/** Menos, quantidade e mais, com botões grandes para o dedo. */
export function QuantityStepper({ name, value, max, onChange }: { name: string; value: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" disabled={value <= 0} onClick={() => onChange(value - 1)} aria-label={`Tirar um ${name}`} className={BUTTON}>
        <Minus aria-hidden="true" className="h-5 w-5" />
      </button>
      <span aria-live="polite" className="w-9 text-center text-xl font-black tabular-nums">
        {value}
      </span>
      <button type="button" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`Colocar um ${name}`} className={BUTTON}>
        <Plus aria-hidden="true" className="h-5 w-5" />
      </button>
    </div>
  );
}
