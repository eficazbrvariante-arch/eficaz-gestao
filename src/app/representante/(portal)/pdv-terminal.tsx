"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote, CreditCard, Minus, Plus, QrCode, Search, ShoppingCart, Trash2, Wallet } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { BarcodeScannerField } from "@/components/ui/barcode-scanner-field";
import type { PdvProduct, ResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { createResellerSaleAction } from "../actions";
import { SaleReceipt } from "./sale-receipt";

type Method = "PIX" | "CASH" | "DEBIT" | "CREDIT";

const METHODS: { value: Method; label: string; icon: typeof QrCode }[] = [
  { value: "PIX", label: "Pix", icon: QrCode },
  { value: "CASH", label: "Dinheiro", icon: Banknote },
  { value: "DEBIT", label: "Débito", icon: CreditCard },
  { value: "CREDIT", label: "Crédito", icon: Wallet },
];

function newRequestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export function PdvTerminal({
  displays,
  products,
}: {
  displays: { id: string; code: string; location: string | null }[];
  products: PdvProduct[];
}) {
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);
  const [displayId, setDisplayId] = useState(displays[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<Method | null>(null);
  const [requestId, setRequestId] = useState(newRequestId);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [receipt, setReceipt] = useState<ResellerReceipt | null>(null);
  const [isPending, startTransition] = useTransition();

  const available = useMemo(() => products.filter((p) => p.displayId === displayId), [products, displayId]);
  const byId = useMemo(() => new Map(available.map((p) => [p.productId, p])), [available]);
  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return available;
    return available.filter(
      (p) => normalize(p.name).includes(q) || p.barcode?.includes(q) || (p.code && normalize(p.code).includes(q))
    );
  }, [available, query]);

  const lines = Object.entries(cart)
    .filter(([id, qty]) => qty > 0 && byId.has(id))
    .map(([id, qty]) => ({ product: byId.get(id)!, quantity: qty }));
  const units = lines.reduce((acc, l) => acc + l.quantity, 0);
  const total = Math.round(lines.reduce((acc, l) => acc + l.quantity * l.product.price, 0) * 100) / 100;

  function setQty(productId: string, quantity: number) {
    const product = byId.get(productId);
    if (!product) return;
    if (quantity > product.stock) {
      setNotice(`Só tem ${product.stock} un. de ${product.name} no expositor.`);
      quantity = product.stock;
    } else {
      setNotice(undefined);
    }
    setCart((c) => ({ ...c, [productId]: Math.max(0, quantity) }));
  }

  function add(product: PdvProduct) {
    setQty(product.productId, (cart[product.productId] ?? 0) + 1);
  }

  /** Leitor de código de barras (ou Enter na busca): código exato entra direto no carrinho. */
  function addByCode(raw: string) {
    const code = raw.trim();
    if (!code) return false;
    const match = available.find((p) => p.barcode === code || (p.code && p.code.toLowerCase() === code.toLowerCase()));
    if (match) {
      add(match);
      setQuery("");
      return true;
    }
    if (filtered.length === 1) {
      add(filtered[0]);
      setQuery("");
      return true;
    }
    setNotice(`Nenhum produto com o código ${code} neste expositor.`);
    return false;
  }

  function changeDisplay(id: string) {
    setDisplayId(id);
    setCart({});
    setMethod(null);
  }

  function finish() {
    if (!method || lines.length === 0) return;
    setError(undefined);
    startTransition(async () => {
      const result = await createResellerSaleAction({
        displayId,
        clientRequestId: requestId,
        paymentMethod: method,
        items: lines.map((l) => ({ productId: l.product.productId, quantity: l.quantity })),
      });
      if (result.error || !result.receipt) {
        // Mantém o mesmo `requestId`: tentar de novo nunca grava duas vendas.
        setError(result.error ?? "Não foi possível registrar a venda.");
        router.refresh();
        return;
      }
      setReceipt(result.receipt);
      router.refresh();
    });
  }

  function newSale() {
    setReceipt(null);
    setCart({});
    setMethod(null);
    setError(undefined);
    setNotice(undefined);
    setRequestId(newRequestId());
    setTimeout(() => searchRef.current?.focus(), 50);
  }

  if (receipt) return <SaleReceipt receipt={receipt} onNewSale={newSale} />;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="mb-4 flex flex-wrap gap-2">
          {displays.length > 1 && (
            <select
              value={displayId}
              onChange={(e) => changeDisplay(e.target.value)}
              className="rounded-xl border border-neutral-300 bg-white px-3 py-3 text-sm font-medium"
              aria-label="Expositor"
            >
              {displays.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code}
                  {d.location ? ` · ${d.location}` : ""}
                </option>
              ))}
            </select>
          )}
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" />
            <input
              ref={searchRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addByCode(query);
                }
              }}
              placeholder="Nome ou código de barras"
              className="w-full rounded-xl border border-neutral-300 bg-white py-3 pl-10 pr-3 text-base text-neutral-900 placeholder:text-neutral-400 focus:border-green-600 focus:outline-none focus:ring-2 focus:ring-green-600/20"
              aria-label="Buscar produto"
            />
          </div>
          <BarcodeScannerField onScanned={(code) => addByCode(code)} className="h-auto rounded-xl py-3" />
        </div>

        {notice && (
          <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
            {notice}
          </p>
        )}

        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
          {filtered.map((p) => {
            const inCart = cart[p.productId] ?? 0;
            const left = p.stock - inCart;
            return (
              <button
                key={p.productId}
                type="button"
                onClick={() => add(p)}
                disabled={left <= 0}
                className={`flex flex-col rounded-2xl border-2 bg-white p-3 text-left shadow-sm transition hover:border-green-500 disabled:cursor-not-allowed disabled:opacity-50 ${
                  inCart > 0 ? "border-green-500" : "border-neutral-200"
                }`}
              >
                <div className="mb-2 flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-neutral-100">
                  {p.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imageUrl} alt="" className="h-full w-full object-contain" loading="lazy" />
                  ) : (
                    <span className="text-xs text-neutral-400">sem foto</span>
                  )}
                </div>
                <p className="line-clamp-2 flex-1 text-sm font-semibold text-neutral-900">{p.name}</p>
                <p className="mt-1 text-lg font-bold text-neutral-900">{formatBRL(p.price)}</p>
                <span className="mt-1 w-fit rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                  {left} em estoque
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <p className="col-span-full rounded-xl bg-white p-4 text-sm text-neutral-500">
              Nenhum produto encontrado neste expositor.
            </p>
          )}
        </div>
      </section>

      {units > 0 && (
        <button
          type="button"
          onClick={() => document.getElementById("pdv-carrinho")?.scrollIntoView({ behavior: "smooth" })}
          className="fixed inset-x-4 bottom-20 z-20 flex items-center justify-between rounded-xl bg-green-600 px-4 py-3 font-bold text-white shadow-lg lg:hidden"
        >
          <span className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5" />
            Ver carrinho · {units} un.
          </span>
          <span>{formatBRL(total)}</span>
        </button>
      )}

      <aside
        id="pdv-carrinho"
        className="h-fit scroll-mt-20 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm lg:sticky lg:top-6"
      >
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-neutral-900">
          <ShoppingCart className="h-5 w-5 text-green-600" />
          Carrinho {units > 0 && <span className="text-sm font-normal text-neutral-500">· {units} un.</span>}
        </h2>

        {lines.length === 0 ? (
          <p className="mb-4 text-sm text-neutral-500">Toque num produto ou leia o código para adicionar.</p>
        ) : (
          <ul className="mb-4 divide-y divide-neutral-100">
            {lines.map(({ product, quantity }) => (
              <li key={product.productId} className="py-2">
                <div className="flex justify-between gap-2">
                  <span className="text-sm font-medium text-neutral-900">{product.name}</span>
                  <span className="text-sm font-semibold text-neutral-900">{formatBRL(quantity * product.price)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQty(product.productId, quantity - 1)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-300"
                    aria-label={`Diminuir ${product.name}`}
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-8 text-center font-semibold">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQty(product.productId, quantity + 1)}
                    disabled={quantity >= product.stock}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600 text-white disabled:opacity-40"
                    aria-label={`Aumentar ${product.name}`}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                  <span className="text-xs text-neutral-500">× {formatBRL(product.price)}</span>
                  <button
                    type="button"
                    onClick={() => setQty(product.productId, 0)}
                    className="ml-auto text-neutral-400 hover:text-red-600"
                    aria-label={`Tirar ${product.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="mb-4 flex items-baseline justify-between border-t border-neutral-200 pt-3">
          <span className="text-neutral-600">Total</span>
          <span className="text-3xl font-bold text-neutral-900">{formatBRL(total)}</span>
        </div>

        <p className="mb-2 text-sm font-medium text-neutral-700">Forma de pagamento</p>
        <div className="mb-4 grid grid-cols-2 gap-2">
          {METHODS.map((m) => {
            const Icon = m.icon;
            const selected = method === m.value;
            return (
              <button
                key={m.value}
                type="button"
                onClick={() => setMethod(m.value)}
                className={`flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-3 text-sm font-semibold transition ${
                  selected ? "border-green-600 bg-green-50 text-green-800" : "border-neutral-200 text-neutral-700"
                }`}
                aria-pressed={selected}
              >
                <Icon className="h-4 w-4" />
                {m.label}
              </button>
            );
          })}
        </div>

        {error && (
          <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={finish}
          disabled={isPending || lines.length === 0 || !method}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-4 text-lg font-bold text-white shadow hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {isPending ? "Registrando..." : `Finalizar venda${total > 0 ? ` · ${formatBRL(total)}` : ""}`}
        </button>
        {lines.length > 0 && !method && (
          <p className="mt-2 text-center text-xs text-neutral-500">Escolha a forma de pagamento.</p>
        )}
      </aside>
    </div>
  );
}
