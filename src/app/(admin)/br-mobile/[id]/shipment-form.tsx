"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { parseMoneyInput, unitGain } from "@/modules/displays/transfer";
import type { ShippableProduct } from "@/modules/br-mobile/mobile-service";
import { refuseRestockAction, sendShipmentAction } from "../actions";

type RestockRequest = { id: string; sentAt: string; notes: string | null; items: { productId: string; name: string; quantity: number }[] };
type Line = { product: ShippableProduct; quantity: string; price: string; transfer: string };

const SHOWN = 12;
const toText = (value: number) => value.toFixed(2).replace(".", ",");
const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function check(line: Line) {
  const quantity = Number(line.quantity);
  const price = parseMoneyInput(line.price);
  const transfer = parseMoneyInput(line.transfer);
  let error: string | null = null;
  if (!Number.isInteger(quantity) || quantity < 1) error = "Informe a quantidade";
  else if (quantity > line.product.stock) error = `A loja só tem ${line.product.stock}`;
  else if (!price) error = "Informe o preço de venda";
  else if (transfer === null) error = "Informe o repasse à loja";
  else if (transfer > price) error = "O repasse não pode ser maior que o preço";
  return { quantity, price: price ?? 0, transfer: transfer ?? 0, error };
}

const newLine = (product: ShippableProduct, quantity = 1): Line => ({
  product,
  quantity: String(quantity),
  price: toText(product.price),
  transfer: product.transfer === null ? "" : toText(product.transfer),
});

export function ShipmentForm({
  resellerId,
  products,
  available,
  request,
}: {
  resellerId: string;
  products: ShippableProduct[];
  available: number;
  /** Pedido de reposição em aberto, para montar o envio com um clique. */
  request?: RestockRequest;
}) {
  const [term, setTerm] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [attending, setAttending] = useState<string>();
  const showToast = useToast();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function fillFrom(current: RestockRequest) {
    setError(undefined);
    setAttending(current.id);
    setLines(
      current.items.flatMap((i) => {
        const product = products.find((p) => p.id === i.productId);
        return product && product.stock > 0 ? [newLine(product, Math.min(i.quantity, product.stock))] : [];
      })
    );
  }

  function refuse(id: string) {
    if (!window.confirm("Cancelar este pedido de reposição? O motoboy vai ver como cancelado.")) return;
    startTransition(async () => {
      const result = await refuseRestockAction(resellerId, id);
      setError(result.error);
      if (result.success) showToast(result.success);
    });
  }

  const requestCard = request && (
    <section className="rounded-xl border border-warning/60 bg-warning/10 p-4">
      <h3 className="font-bold text-foreground">Ele pediu reposição</h3>
      <p className="text-xs text-text-secondary">Enviado em {request.sentAt}</p>
      <ul className="my-2 text-sm text-foreground">
        {request.items.map((i) => {
          const stock = products.find((p) => p.id === i.productId)?.stock ?? 0;
          return (
            <li key={i.productId}>
              <strong>{i.quantity}x</strong> {i.name}
              {stock < i.quantity && <span className="text-warning"> · a loja tem {stock}</span>}
            </li>
          );
        })}
      </ul>
      {request.notes && <p className="mb-2 text-sm text-foreground">Recado: {request.notes}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="brand" fullWidth={false} className="min-h-11" disabled={isPending} onClick={() => fillFrom(request)}>
          Montar envio com este pedido
        </Button>
        <Button type="button" variant="secondary" fullWidth={false} className="min-h-11" disabled={isPending} onClick={() => refuse(request.id)}>
          Cancelar pedido
        </Button>
      </div>
    </section>
  );

  if (products.length === 0) {
    return (
      <div className="space-y-4">
        {requestCard}
        <FormBanner message={error} variant="error" />
        <p className="text-sm text-text-secondary">Nenhum produto ativo na loja.</p>
      </div>
    );
  }

  const words = normalize(term).split(/\s+/).filter(Boolean);
  const found = products
    .filter((p) => {
      if (lines.some((l) => l.product.id === p.id)) return false;
      const text = normalize(`${p.name} ${p.category} ${p.code ?? ""} ${p.barcode ?? ""}`);
      // Sem busca, só o que dá para enviar; buscando, o sem estoque aparece com o motivo.
      return words.length === 0 ? p.stock > 0 : words.every((word) => text.includes(word));
    })
    .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0));
  const checked = lines.map(check);
  const total = checked.reduce((acc, c) => acc + (c.error ? 0 : c.quantity * c.transfer), 0);
  const gain = checked.reduce((acc, c) => acc + (c.error ? 0 : c.quantity * unitGain(c.price, c.transfer)), 0);
  const overLimit = Math.round(total * 100) > Math.round(available * 100);
  const blocked = lines.length === 0 || overLimit || checked.some((c) => c.error);

  const change = (id: string, field: "quantity" | "price" | "transfer", value: string) =>
    setLines((current) => current.map((l) => (l.product.id === id ? { ...l, [field]: value } : l)));

  function add(product: ShippableProduct) {
    setError(undefined);
    setLines((current) => [...current, newLine(product)]);
  }

  function submit() {
    setError(undefined);
    startTransition(async () => {
      const result = await sendShipmentAction(resellerId, {
        clientRequestId: requestId,
        restockRequestId: attending,
        items: lines.map((l, i) => ({
          productId: l.product.id,
          quantity: checked[i].quantity,
          unitPrice: checked[i].price,
          transferPrice: checked[i].transfer,
        })),
      });
      setError(result.error);
      if (result.success) {
        showToast(result.success);
        setLines([]);
        setAttending(undefined);
        setTerm("");
        // Só troca depois de gravar: reenviar por falha de internet não baixa o estoque duas vezes.
        setRequestId(crypto.randomUUID());
      }
    });
  }

  return (
    <div className="space-y-4">
      {requestCard}
      {lines.length === 0 && <FormBanner message={error} variant="error" />}
      <div>
        <Label htmlFor="mb-search">Buscar produto</Label>
        <Input id="mb-search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Nome, código ou categoria (todos os produtos da loja)" autoComplete="off" />
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {found.slice(0, SHOWN).map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => add(p)}
              disabled={p.stock === 0}
              className="flex min-h-16 w-full items-center gap-3 rounded-xl border border-border bg-surface-elevated p-2 text-left enabled:hover:border-border-active enabled:hover:bg-surface-hover disabled:cursor-not-allowed"
            >
              {p.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
                <img src={p.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-white object-contain" />
              )}
              <span className="min-w-0 flex-1 text-sm">
                <span className="line-clamp-2 font-semibold text-foreground">{p.name}</span>
                <span className="block text-text-secondary">
                  {formatBRL(p.price)} · {p.stock === 0 ? <strong className="text-warning">sem estoque na loja</strong> : `${p.stock} na loja`}
                </span>
              </span>
              {p.stock > 0 && <Plus aria-hidden="true" className="h-5 w-5 shrink-0 text-brand" />}
            </button>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="text-sm text-text-secondary">Nenhum produto encontrado.</p>}
      {found.length > SHOWN && <p className="text-sm text-text-secondary">Mais {found.length - SHOWN} produtos. Use a busca para achar.</p>}

      {lines.length > 0 && (
        <div className="space-y-3 border-t border-border pt-4">
          <h3 className="font-bold text-foreground">Neste envio</h3>
          {lines.map((line, i) => {
            const { id, name } = line.product;
            const c = checked[i];
            return (
              <div key={id} className="rounded-xl border border-border bg-surface-elevated p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="font-semibold text-foreground">{name}</p>
                  <button
                    type="button"
                    onClick={() => setLines((current) => current.filter((l) => l.product.id !== id))}
                    aria-label={`Tirar ${name} do envio`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-hover hover:text-foreground"
                  >
                    <Trash2 aria-hidden="true" className="h-5 w-5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <Label htmlFor={`q-${id}`}>Quantidade</Label>
                    <Input id={`q-${id}`} type="number" min={1} max={line.product.stock} value={line.quantity} onChange={(e) => change(id, "quantity", e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor={`p-${id}`}>Preço de venda (R$)</Label>
                    <Input id={`p-${id}`} inputMode="decimal" value={line.price} onChange={(e) => change(id, "price", e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor={`t-${id}`}>Repasse à loja (R$)</Label>
                    <Input id={`t-${id}`} inputMode="decimal" value={line.transfer} onChange={(e) => change(id, "transfer", e.target.value)} />
                  </div>
                </div>
                {c.error ? (
                  <p className="mt-2 text-sm text-warning">{c.error}</p>
                ) : (
                  <p className="mt-2 text-sm text-foreground">
                    A loja recebe <strong>{formatBRL(c.transfer)}</strong> e ele ganha{" "}
                    <strong className="text-brand">{formatBRL(unitGain(c.price, c.transfer))}</strong> em cada um
                    {unitGain(c.price, c.transfer) > c.transfer && (
                      <span className="mt-1 block text-warning">Ele ganha mais do que a loja. Confira se o repasse não está trocado.</span>
                    )}
                  </p>
                )}
              </div>
            );
          })}
          <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            {[
              ["Repasse à loja neste envio", formatBRL(total)],
              ["Ganho dele se vender tudo", formatBRL(gain)],
              ["Limite livre antes do envio", formatBRL(available)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-surface-elevated px-3 py-2">
                <dt className="text-xs text-text-secondary">{label}</dt>
                <dd className="text-lg font-bold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          {overLimit && (
            <p role="alert" className="text-sm font-semibold text-danger">
              Passa do limite dele em {formatBRL(total - available)}. Diminua a quantidade.
            </p>
          )}
          <FormBanner message={error} variant="error" />
          <Button type="button" variant="brand" className="min-h-12 text-base" disabled={isPending || blocked} onClick={submit}>
            {isPending ? "Enviando..." : "Enviar para a mochila"}
          </Button>
        </div>
      )}
    </div>
  );
}
