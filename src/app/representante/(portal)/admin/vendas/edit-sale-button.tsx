"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { parseMoneyInput, round2 } from "@/modules/displays/transfer";
import { editSaleAction } from "../../../actions";

type Line = { id: string; name: string; quantity: number; unitPrice: number; transferPrice: number };
type Method = "CASH" | "PIX" | "DEBIT" | "CREDIT";

const METHODS: { value: Method; label: string }[] = [
  { value: "CASH", label: "Dinheiro" },
  { value: "PIX", label: "Pix" },
  { value: "DEBIT", label: "Débito" },
  { value: "CREDIT", label: "Crédito" },
];

const toInput = (value: number) => value.toFixed(2).replace(".", ",");

/**
 * Corrige uma venda com o caixa aberto: forma de pagamento e preço de cada
 * item (mesmo que o PDV da loja). Produto e quantidade não mudam.
 */
export function EditSaleButton({
  saleId,
  number,
  paymentMethod,
  lines,
}: {
  saleId: string;
  number: number;
  paymentMethod: string;
  lines: Line[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<Method>(paymentMethod as Method);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [pinStep, setPinStep] = useState<{ loss: number } | null>(null);
  const [pin, setPin] = useState("");
  const [isPending, startTransition] = useTransition();

  function openDialog() {
    setMethod(paymentMethod as Method);
    setPrices(Object.fromEntries(lines.map((l) => [l.id, toInput(l.unitPrice)])));
    setError(undefined);
    setPinStep(null);
    setPin("");
    setOpen(true);
  }

  const parsed = lines.map((l) => ({ line: l, price: parseMoneyInput(prices[l.id] ?? "") }));
  const total = round2(parsed.reduce((acc, p) => acc + (p.price ?? 0) * p.line.quantity, 0));
  const transfer = round2(lines.reduce((acc, l) => acc + l.transferPrice * l.quantity, 0));
  const invalid = parsed.some((p) => p.price === null);

  function save() {
    if (invalid) return;
    if (pinStep && pin.length < 4) return;
    setError(undefined);
    startTransition(async () => {
      const result = await editSaleAction(saleId, {
        paymentMethod: method,
        prices: parsed.map((p) => ({ itemId: p.line.id, unitPrice: p.price! })),
        pin: pinStep ? pin : undefined,
      });
      if (result.error) {
        setError(result.error);
        if (result.pinRequired) {
          // O servidor calcula o prejuízo; a tela só mostra.
          setPinStep((cur) => ({ loss: result.loss ?? cur?.loss ?? 0 }));
          setPin("");
        }
        return;
      }
      setOpen(false);
      window.alert(result.success);
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="rounded-lg border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50"
      >
        Editar
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 text-left sm:items-center">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <p className="text-lg font-bold text-neutral-900">Editar venda nº {number}</p>
            <p className="mb-4 text-xs text-neutral-500">
              Dá para trocar a forma de pagamento e o preço dos itens. Para trocar produto ou quantidade,
              cancele a venda e faça de novo.
            </p>

            <p className="mb-2 text-sm font-semibold text-neutral-800">Forma de pagamento</p>
            <div className="mb-4 grid grid-cols-2 gap-2">
              {METHODS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setMethod(m.value)}
                  className={
                    method === m.value
                      ? "rounded-xl border-2 border-green-600 bg-green-50 px-3 py-2 font-semibold text-green-800"
                      : "rounded-xl border-2 border-neutral-200 px-3 py-2 text-neutral-700"
                  }
                >
                  {m.label}
                </button>
              ))}
            </div>

            <p className="mb-2 text-sm font-semibold text-neutral-800">Preço de cada unidade</p>
            <ul className="mb-4 space-y-3">
              {parsed.map(({ line, price }) => {
                const belowTransfer = price !== null && price < line.transferPrice;
                return (
                  <li key={line.id}>
                    <label htmlFor={`price-${line.id}`} className="block text-sm text-neutral-800">
                      {line.quantity}x {line.name}
                    </label>
                    <input
                      id={`price-${line.id}`}
                      inputMode="decimal"
                      value={prices[line.id] ?? ""}
                      onChange={(e) => setPrices((cur) => ({ ...cur, [line.id]: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-base text-neutral-900"
                    />
                    <p className={belowTransfer || price === null ? "text-xs text-red-600" : "text-xs text-neutral-500"}>
                      {price === null
                        ? "Digite um valor válido."
                        : belowTransfer
                          ? `Abaixo do repasse (${formatBRL(line.transferPrice)}): prejuízo de ${formatBRL(round2((line.transferPrice - price) * line.quantity))} — precisa do PIN.`
                          : `Repasse à loja: ${formatBRL(line.transferPrice)} · seu ganho: ${formatBRL(round2(price - line.transferPrice))} por unidade`}
                    </p>
                  </li>
                );
              })}
            </ul>

            <div className="mb-4 rounded-xl bg-neutral-50 p-3 text-sm">
              <p className="flex justify-between font-bold text-neutral-900">
                <span>Novo total</span>
                <span>{formatBRL(total)}</span>
              </p>
              <p className="flex justify-between text-neutral-600">
                <span>Seu ganho na venda</span>
                <span>{formatBRL(round2(total - transfer))}</span>
              </p>
            </div>

            {pinStep && (
              <div className="mb-4 rounded-xl border-2 border-red-200 bg-red-50 p-3">
                <p className="text-sm font-bold text-red-800">
                  Você assume um prejuízo de {formatBRL(pinStep.loss)} nesta venda.
                </p>
                <p className="mb-2 text-xs text-red-700">
                  O repasse à Eficaz BR continua o mesmo. Digite o PIN do administrativo para confirmar.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))}
                  aria-label="PIN do administrativo"
                  className="w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-center text-lg tracking-widest"
                />
              </div>
            )}

            {error && !(pinStep && error.startsWith("Com este preço")) && (
              <p className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={isPending}
                className="rounded-xl border-2 border-neutral-300 px-4 py-3 font-semibold text-neutral-700"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={save}
                disabled={isPending || invalid}
                className="rounded-xl bg-green-600 px-4 py-3 font-bold text-white hover:bg-green-700 disabled:opacity-50"
              >
                {isPending ? "Salvando..." : pinStep ? "Confirmar com PIN" : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
