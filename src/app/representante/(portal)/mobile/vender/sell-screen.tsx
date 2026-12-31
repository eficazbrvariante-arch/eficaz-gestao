"use client";

import { useState, useTransition } from "react";
import { ArrowLeft, Banknote, CircleCheck, CreditCard, QrCode, type LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { formatBRL } from "@/lib/format";
import type { MobileSaleInput } from "@/lib/validations/br-mobile";
import type { ResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { SaleReceipt } from "../../sale-receipt";
import { mobileSaleAction } from "../actions";
import { QuantityStepper } from "../quantity-stepper";

type Product = { productId: string; name: string; imageUrl: string | null; stock: number; price: number };
type Method = MobileSaleInput["paymentMethod"];

const METHODS: { value: Method; label: string; icon: LucideIcon }[] = [
  { value: "PIX", label: "Pix", icon: QrCode },
  { value: "CASH", label: "Dinheiro", icon: Banknote },
  { value: "DEBIT", label: "Débito", icon: CreditCard },
  { value: "CREDIT", label: "Crédito", icon: CreditCard },
];

/** Nova venda em duas telas: escolher os produtos; receber e confirmar. */
export function SellScreen({ products, payments }: { products: Product[]; payments: string[] }) {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [paying, setPaying] = useState(false);
  const [method, setMethod] = useState<Method>();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [receipt, setReceipt] = useState<ResellerReceipt>();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const lines = products.flatMap((p) => {
    const quantity = Math.min(quantities[p.productId] ?? 0, p.stock);
    return quantity > 0 ? [{ ...p, quantity }] : [];
  });
  const total = Math.round(lines.reduce((acc, l) => acc + l.quantity * l.price, 0) * 100) / 100;
  const units = lines.reduce((acc, l) => acc + l.quantity, 0);

  function newSale() {
    setQuantities({});
    setPaying(false);
    setMethod(undefined);
    setError(undefined);
    setReceipt(undefined);
    setRequestId(crypto.randomUUID());
  }

  function confirm() {
    if (!method) return;
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await mobileSaleAction({
          clientRequestId: requestId,
          paymentMethod: method,
          expectedTotal: total,
          items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
        });
        setError(result.error);
        if (result.receipt) {
          setReceipt(result.receipt);
          window.scrollTo(0, 0);
        }
      } catch {
        // O mesmo `requestId` vai de novo: se a venda já entrou, volta a mesma.
        setError("Sem internet agora. Toque de novo: a venda não duplica.");
      }
    });
  }

  if (receipt) return <SaleReceipt receipt={receipt} onNewSale={newSale} savedNote="Já saiu da sua mochila." />;

  if (products.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Nova venda</h1>
        <p className="rounded-2xl border border-border bg-surface p-5">
          Sua mochila está vazia. Confirme a mercadoria no Início ou peça na Reposição.
        </p>
      </div>
    );
  }

  if (paying && lines.length > 0) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          disabled={isPending}
          onClick={() => setPaying(false)}
          className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 font-semibold"
        >
          <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          Mudar produtos
        </button>
        <section className="rounded-2xl border border-brand/60 bg-brand/10 p-4">
          <h1 className="text-base">Total para cobrar</h1>
          <p className="text-5xl font-black tabular-nums text-brand">{formatBRL(total)}</p>
          <ul className="mt-3 space-y-1">
            {lines.map((l) => (
              <li key={l.productId}>
                {l.quantity}x {l.name}
              </li>
            ))}
          </ul>
        </section>
        <fieldset disabled={isPending}>
          <legend className="mb-2 text-lg font-bold">Como o cliente pagou?</legend>
          <div className="grid grid-cols-2 gap-3">
            {METHODS.filter((m) => payments.includes(m.value)).map(({ value, label, icon: Icon }) => (
              <label
                key={value}
                className={clsx(
                  "flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 text-lg font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand",
                  method === value ? "border-brand bg-brand text-brand-contrast" : "border-border bg-surface"
                )}
              >
                <input type="radio" name="payment" value={value} checked={method === value} onChange={() => setMethod(value)} className="sr-only" />
                <Icon aria-hidden="true" className="h-6 w-6" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {method && (
          <p className="rounded-2xl border border-warning/60 bg-warning/10 p-4 text-base">
            {method === "CASH" ? (
              <>Confira o dinheiro na mão antes de confirmar. Ele fica com você até o acerto.</>
            ) : (
              <>
                Passe na maquininha da Eficaz BR. Só confirme quando ela mostrar <strong>APROVADO</strong>. Foto de
                comprovante não vale.
              </>
            )}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-2xl border border-danger/60 bg-danger/10 p-4 text-base">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={!method || isPending}
          onClick={confirm}
          className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-lg font-bold text-brand-contrast hover:bg-brand-hover disabled:opacity-50"
        >
          <CircleCheck aria-hidden="true" className="h-6 w-6" />
          {isPending ? "Gravando..." : !method ? "Escolha o pagamento" : method === "CASH" ? "Recebi o dinheiro" : "Maquininha aprovou"}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-24">
      <h1 className="text-2xl font-bold">Nova venda</h1>
      <ul className="space-y-3">
        {products.map((p) => (
          <li key={p.productId} className="rounded-2xl border border-border bg-surface p-3">
            <div className="flex items-center gap-3">
              {p.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
                <img src={p.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl bg-white object-contain" />
              )}
              <p className="min-w-0 flex-1 font-bold leading-tight">{p.name}</p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <p>
                <span className="block text-lg font-black tabular-nums">{formatBRL(p.price)}</span>
                <span className="text-sm text-text-secondary">Você tem {p.stock}</span>
              </p>
              <QuantityStepper
                name={p.name}
                value={Math.min(quantities[p.productId] ?? 0, p.stock)}
                max={p.stock}
                onChange={(value) => setQuantities((q) => ({ ...q, [p.productId]: value }))}
              />
            </div>
          </li>
        ))}
      </ul>
      {units > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(73px+env(safe-area-inset-bottom))] z-10 border-t border-border bg-sidebar p-3">
          <button
            type="button"
            onClick={() => {
              setPaying(true);
              window.scrollTo(0, 0);
            }}
            className="mx-auto flex min-h-16 w-full max-w-xl items-center justify-between rounded-2xl bg-brand px-5 text-brand-contrast hover:bg-brand-hover"
          >
            <span className="text-xl font-black tabular-nums">{formatBRL(total)}</span>
            <span className="text-lg font-bold">Receber ({units} un.)</span>
          </button>
        </div>
      )}
    </div>
  );
}
