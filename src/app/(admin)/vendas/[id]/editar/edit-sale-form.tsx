"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Plus, Repeat, Undo2, X } from "lucide-react";
import { formatBRL } from "@/lib/format";
import {
  REVISABLE_METHODS,
  reviseSaleLines,
  type RevisableMethod,
  type RevisionLine,
  type RevisionProduct,
} from "@/modules/sales/sale-revision";
import { IdentityCamera, type CameraStatus, type IdentityCameraHandle } from "@/components/admin/identity-camera";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { searchProductsAction, type PdvProduct } from "../../../pdv/actions";
import { reviseSaleAction } from "../../actions";

const METHOD_LABELS: Record<RevisableMethod, string> = {
  CASH: "Dinheiro",
  PIX: "Pix",
  DEBIT: "Cartão de débito",
  CREDIT: "Cartão de crédito",
};

const CARD = "rounded-xl border border-border bg-surface p-4 shadow-sm";
const round2 = (value: number) => Math.round(value * 100) / 100;

/** "1.234,50", "1234,5" e "1234.50" viram número. */
function parseAmount(text: string) {
  const value = Number(text.includes(",") ? text.replaceAll(".", "").replace(",", ".") : text);
  return text.trim() && Number.isFinite(value) ? round2(value) : 0;
}
const amountText = (value: number) => value.toFixed(2).replace(".", ",");

type Option = RevisionProduct & { stockQty: number };

function toOptions(product: PdvProduct): Option[] {
  const base = { productId: product.id, categoryName: product.categoryName };
  if (product.variants.length === 0) {
    return [{ ...base, variantId: null, name: product.name, unitPrice: round2(product.price), stockQty: product.stockQty }];
  }
  return product.variants.map((variant) => ({
    ...base,
    variantId: variant.id,
    name: `${product.name} (${variant.name})`,
    unitPrice: round2(product.price + variant.priceAdjustment),
    stockQty: variant.stockQty,
  }));
}

function ProductPicker({ itemId, onPick, onClose }: { itemId: string; onPick: (option: Option) => void; onClose: () => void }) {
  const [term, setTerm] = useState("");
  const [options, setOptions] = useState<Option[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string>();
  const [searching, startSearch] = useTransition();

  function search() {
    if (term.trim().length < 2) return;
    setError(undefined);
    startSearch(async () => {
      try {
        const result = await searchProductsAction(term);
        const found = result.products.flatMap(toOptions).filter((option) => option.unitPrice > 0);
        // Leitor de código de barras: um produto só, já escolhe.
        if (result.exact && found.length === 1) return onPick(found[0]);
        setOptions(found);
        setMore(result.totalCount > result.products.length);
      } catch {
        setError("Não foi possível buscar. Tente de novo.");
      }
    });
  }

  return (
    <div className="mt-3 rounded-lg border border-border p-3">
      <Label htmlFor={`busca-${itemId}`}>Qual é o produto certo?</Label>
      <div className="flex gap-2">
        <Input
          id={`busca-${itemId}`}
          autoFocus
          autoComplete="off"
          placeholder="Nome ou código de barras"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            search();
          }}
          className="min-w-0 flex-1"
        />
        <Button type="button" variant="secondary" fullWidth={false} onClick={search} disabled={searching}>
          {searching ? "Buscando..." : "Buscar"}
        </Button>
        <Button type="button" variant="ghost" fullWidth={false} onClick={onClose} aria-label="Fechar a busca" className="px-2">
          <X className="size-4" aria-hidden />
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {options && (
        <div className="mt-2 max-h-64 overflow-y-auto" aria-live="polite">
          {options.length === 0 && <p className="py-2 text-sm text-text-secondary">Nenhum produto encontrado.</p>}
          {options.map((option) => (
            <button
              key={`${option.productId}-${option.variantId}`}
              type="button"
              onClick={() => onPick(option)}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm text-foreground hover:bg-surface-hover"
            >
              <span>
                {option.name}
                <span className="block text-xs text-text-secondary">
                  {option.stockQty > 0 ? `${option.stockQty} em estoque` : "Sem estoque no sistema"}
                </span>
              </span>
              <span className="shrink-0 font-medium">{formatBRL(option.unitPrice)}</span>
            </button>
          ))}
          {more && <p className="py-2 text-xs text-text-secondary">Há mais produtos. Digite mais palavras para achar.</p>}
        </div>
      )}
    </div>
  );
}

export function EditSaleForm({
  saleId,
  total: oldTotal,
  employees,
  needsPhoto,
  items,
  payments: oldPayments,
}: {
  saleId: string;
  total: number;
  employees: { id: string; name: string }[];
  needsPhoto: boolean;
  items: (RevisionLine & { locked: boolean })[];
  payments: { method: RevisableMethod; amount: number }[];
}) {
  const router = useRouter();
  const cameraRef = useRef<IdentityCameraHandle>(null);
  const [camera, setCamera] = useState<CameraStatus>("opening");
  const [swaps, setSwaps] = useState<Map<string, RevisionProduct>>(new Map());
  const [picking, setPicking] = useState<string>();
  // A última forma sempre completa o total, então o valor dela não é digitado.
  const [payments, setPayments] = useState(() =>
    oldPayments.map((p) => ({ method: p.method, text: amountText(p.amount) }))
  );
  // Começa vazio de propósito: quem troca precisa escolher o próprio nome.
  const [editorId, setEditorId] = useState("");
  const [error, setError] = useState<string>();
  const [saving, startSaving] = useTransition();

  const revision = reviseSaleLines(items, swaps);
  const swappedLines = revision.ok ? revision.lines.filter((line) => line.swapped) : [];
  const total = revision.ok && swappedLines.length > 0 ? revision.total : oldTotal;
  const difference = round2(total - oldTotal);

  const typed = payments.slice(0, -1).map((p) => parseAmount(p.text));
  const amounts = [...typed, round2(total - typed.reduce((sum, value) => sum + value, 0))];
  const paymentsValid = amounts.every((amount) => amount > 0);
  const key = (list: { method: string; amount: number }[]) =>
    list.map((p) => `${p.method}:${p.amount.toFixed(2)}`).sort().join("|");
  const paymentsChanged =
    key(oldPayments) !== key(payments.map((p, index) => ({ method: p.method, amount: amounts[index] })));
  const changed = swappedLines.length > 0 || paymentsChanged;

  function setSwap(itemId: string, product: RevisionProduct | null) {
    setSwaps((current) => {
      const next = new Map(current);
      if (product) next.set(itemId, product);
      else next.delete(itemId);
      return next;
    });
    setPicking(undefined);
    setError(undefined);
  }

  function save() {
    setError(undefined);
    const photo = needsPhoto ? (cameraRef.current?.capture() ?? null) : null;
    if (needsPhoto && !photo) {
      setError("A câmera ainda não está pronta. Espere a sua imagem aparecer e salve de novo.");
      return;
    }
    startSaving(async () => {
      try {
        const result = await reviseSaleAction(saleId, {
          editorId,
          swaps: swappedLines.map(({ itemId, productId, variantId }) => ({ itemId, productId, variantId })),
          payments: payments.map((p, index) => ({ method: p.method, amount: amounts[index] })),
          photo,
        });
        if ("error" in result) setError(result.error);
        else router.push(`/vendas/${saleId}`);
      } catch {
        setError("A conexão falhou. Abra a venda e confira se a edição entrou antes de tentar de novo.");
      }
    });
  }

  return (
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_280px]">
      <div className="space-y-4">
        <section className={CARD}>
          <h2 className="mb-1 text-base font-semibold text-foreground">Produtos</h2>
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const swap = swappedLines.find((line) => line.itemId === item.itemId);
              return (
                <li key={item.itemId} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 text-sm">
                      <p className={swap ? "text-text-secondary line-through" : "font-medium text-foreground"}>
                        {item.quantity} × {item.name}
                      </p>
                      {swap && (
                        <p className="mt-1 flex items-start gap-1.5 font-medium text-foreground">
                          <ArrowRight className="mt-0.5 size-4 shrink-0" aria-hidden />
                          {swap.quantity} × {swap.name}
                        </p>
                      )}
                      <p className="mt-0.5 text-text-secondary">
                        {formatBRL(swap?.total ?? item.unitPrice * item.quantity - item.discount)}
                      </p>
                    </div>
                    {item.locked ? (
                      <span className="text-sm text-text-secondary">Já teve troca por defeito</span>
                    ) : swaps.has(item.itemId) ? (
                      <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 gap-1.5" onClick={() => setSwap(item.itemId, null)} disabled={saving}>
                        <Undo2 className="size-4" aria-hidden /> Desfazer
                      </Button>
                    ) : (
                      <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 gap-1.5" onClick={() => setPicking(item.itemId)} disabled={saving}>
                        <Repeat className="size-4" aria-hidden /> Trocar produto
                      </Button>
                    )}
                  </div>
                  {picking === item.itemId && (
                    <ProductPicker itemId={item.itemId} onPick={(option) => setSwap(item.itemId, option)} onClose={() => setPicking(undefined)} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={CARD}>
          <h2 className="mb-3 text-base font-semibold text-foreground">Pagamento</h2>
          <div className="space-y-3">
            {payments.map((payment, index) => {
              const last = index === payments.length - 1;
              return (
                <div key={index} className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={`forma-${index}`}>{payments.length > 1 ? `Forma ${index + 1}` : "Forma"}</Label>
                    <Select
                      id={`forma-${index}`}
                      value={payment.method}
                      disabled={saving}
                      className="min-h-11"
                      onChange={(e) =>
                        setPayments((list) => list.map((p, i) => (i === index ? { ...p, method: e.target.value as RevisableMethod } : p)))
                      }
                    >
                      {REVISABLE_METHODS.map((method) => (
                        <option key={method} value={method}>{METHOD_LABELS[method]}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="w-32">
                    <Label htmlFor={`valor-${index}`}>Valor (R$)</Label>
                    <Input
                      id={`valor-${index}`}
                      inputMode="decimal"
                      autoComplete="off"
                      readOnly={last}
                      disabled={saving}
                      className={last ? "min-h-11 bg-surface-hover" : "min-h-11"}
                      value={last ? amountText(amounts[index]) : payment.text}
                      onChange={(e) =>
                        setPayments((list) => list.map((p, i) => (i === index ? { ...p, text: e.target.value } : p)))
                      }
                    />
                  </div>
                  {payments.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      fullWidth={false}
                      className="min-h-11 px-3"
                      aria-label={`Tirar a forma ${index + 1}`}
                      disabled={saving}
                      onClick={() => setPayments((list) => list.filter((_, i) => i !== index))}
                    >
                      <X className="size-4" aria-hidden />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
          {payments.length > 1 && (
            <p className="mt-2 text-sm text-text-secondary">O último valor se completa sozinho até fechar o total.</p>
          )}
          {payments.length === 1 && (
            <Button
              type="button"
              variant="secondary"
              fullWidth={false}
              className="mt-3 min-h-11 gap-1.5"
              disabled={saving}
              onClick={() =>
                setPayments((list) => [
                  { ...list[0], text: "" },
                  { method: REVISABLE_METHODS.find((method) => method !== list[0].method)!, text: "" },
                ])
              }
            >
              <Plus className="size-4" aria-hidden /> Combinar duas formas
            </Button>
          )}
        </section>
      </div>

      <aside className={`${CARD} space-y-4 md:sticky md:top-4`}>
        <div>
          <Label htmlFor="quem-troca">Quem está fazendo a troca</Label>
          <Select
            id="quem-troca"
            className="min-h-11"
            value={editorId}
            disabled={saving}
            onChange={(e) => setEditorId(e.target.value)}
          >
            <option value="">Escolha seu nome</option>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.name}
              </option>
            ))}
          </Select>
        </div>
        {needsPhoto && (
          <IdentityCamera
            ref={cameraRef}
            onStatus={setCamera}
            hint="Centralize o seu rosto. A foto é tirada ao salvar e só o Administrador vê."
          />
        )}
        <div aria-live="polite" className="space-y-1 text-sm text-foreground">
          <p className="flex justify-between text-base font-semibold">
            <span>Total</span>
            <span>{formatBRL(total)}</span>
          </p>
          {difference !== 0 && (
            <>
              <p className="flex justify-between text-text-secondary">
                <span>Antes</span>
                <span>{formatBRL(oldTotal)}</span>
              </p>
              <p className="rounded-md border border-border p-2 font-semibold">
                {difference > 0 ? "Cobrar do cliente" : "Devolver ao cliente"}: {formatBRL(Math.abs(difference))}
              </p>
            </>
          )}
          {paymentsChanged && (
            <p className="text-text-secondary">
              O sistema só corrige o registro. Pix e cartão precisam ser cobrados ou devolvidos por você.
            </p>
          )}
        </div>
        <div role="alert">
          <FormBanner
            message={error ?? (revision.ok ? undefined : revision.error)}
            variant="error"
          />
        </div>
        {changed && !editorId && (
          <p className="text-sm text-text-secondary">Escolha quem está fazendo a troca para salvar.</p>
        )}
        {!paymentsValid && (
          <p className="text-sm text-text-secondary">Digite quanto foi pago em cada forma, sem passar do total.</p>
        )}
        <Button
          type="button"
          variant="brand"
          className="min-h-11"
          onClick={save}
          disabled={saving || !changed || !editorId || !revision.ok || !paymentsValid || (needsPhoto && camera !== "ready")}
        >
          {saving ? "Salvando..." : needsPhoto ? "Tirar foto e salvar" : "Salvar edição"}
        </Button>
      </aside>
    </div>
  );
}
