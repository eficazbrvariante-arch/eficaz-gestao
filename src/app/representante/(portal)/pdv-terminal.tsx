"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banknote, CreditCard, Gift, Minus, Plus, QrCode, Search, ShoppingCart, Tag, Trash2, Wallet } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { BarcodeScannerField } from "@/components/ui/barcode-scanner-field";
import type { PdvProduct, ResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import { applyDiscounts, parseMoneyInput, type DiscountInput } from "@/modules/displays/transfer";
import { createResellerSaleAction } from "../actions";
import { SaleReceipt } from "./sale-receipt";
import { CustomerPicker, type PickedCustomer } from "./customer-picker";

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

/** Desconto como digitado na tela (texto), antes de virar número. */
type DiscountDraft = { type: DiscountInput["type"]; raw: string };

function toDiscount(draft: DiscountDraft | undefined): DiscountInput | null {
  if (!draft) return null;
  const value = parseMoneyInput(draft.raw);
  if (value === null || value <= 0) return null;
  return { type: draft.type, value: draft.type === "PERCENT" ? Math.min(value, 100) : value };
}

function withoutKey<T>(record: Record<string, T>, key: string) {
  const next = { ...record };
  delete next[key];
  return next;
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
  displays: { id: string; label: string; location: string | null }[];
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
  const [lineDiscounts, setLineDiscounts] = useState<Record<string, DiscountDraft>>({});
  const [editingDiscount, setEditingDiscount] = useState<string | null>(null);
  const [saleDiscount, setSaleDiscount] = useState<DiscountDraft | null>(null);
  const [pinStep, setPinStep] = useState<{ loss: number } | null>(null);
  const [pin, setPin] = useState("");
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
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
  // Prévia na tela; o servidor recalcula tudo (e confere o repasse, que a tela não conhece).
  const priced = applyDiscounts(
    lines.map((l) => ({
      productId: l.product.productId,
      quantity: l.quantity,
      listPrice: l.product.price,
      transferPrice: 0,
      discount: toDiscount(lineDiscounts[l.product.productId]),
    })),
    toDiscount(saleDiscount ?? undefined)
  );
  const pricedById = new Map(priced.lines.map((l) => [l.productId, l]));
  const total = priced.total;

  function setQty(productId: string, quantity: number) {
    const product = byId.get(productId);
    if (!product) return;
    if (quantity > product.stock) {
      setNotice(`Só tem ${product.stock} un. de ${product.name} no expositor.`);
      quantity = product.stock;
    } else {
      setNotice(undefined);
    }
    setPinStep(null);
    setCart((c) => ({ ...c, [productId]: Math.max(0, quantity) }));
    if (quantity <= 0) {
      setLineDiscounts((cur) => withoutKey(cur, productId));
      if (editingDiscount === productId) setEditingDiscount(null);
    }
  }

  function setLineDiscount(productId: string, draft: DiscountDraft | null) {
    setPinStep(null);
    setLineDiscounts((cur) => (draft ? { ...cur, [productId]: draft } : withoutKey(cur, productId)));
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
    clearDiscounts();
  }

  function clearDiscounts() {
    setLineDiscounts({});
    setEditingDiscount(null);
    setSaleDiscount(null);
    setPinStep(null);
    setPin("");
  }

  function finish(withPin?: string) {
    if (!method || lines.length === 0) return;
    setError(undefined);
    startTransition(async () => {
      const result = await createResellerSaleAction({
        displayId,
        clientRequestId: requestId,
        paymentMethod: method,
        items: lines.map((l) => ({
          productId: l.product.productId,
          quantity: l.quantity,
          discount: toDiscount(lineDiscounts[l.product.productId]),
        })),
        saleDiscount: toDiscount(saleDiscount ?? undefined),
        pin: withPin,
        customerId: customer?.id ?? null,
      });
      if (result.error || !result.receipt) {
        // Mantém o mesmo `requestId`: tentar de novo nunca grava duas vendas.
        setError(result.error ?? "Não foi possível registrar a venda.");
        if (result.pinRequired) {
          // Abaixo do repasse (ou brinde): o servidor informa o prejuízo e pede o PIN.
          setPinStep((cur) => ({ loss: result.loss ?? cur?.loss ?? 0 }));
          setPin("");
        } else {
          setPinStep(null);
        }
        router.refresh();
        return;
      }
      setPinStep(null);
      setPin("");
      setReceipt(result.receipt);
      router.refresh();
    });
  }

  function newSale() {
    setReceipt(null);
    setCart({});
    setMethod(null);
    clearDiscounts();
    setCustomer(null);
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
                  {d.label}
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
            {lines.map(({ product, quantity }) => {
              const line = pricedById.get(product.productId);
              const draft = lineDiscounts[product.productId];
              const lineCut = line ? line.discountAmount : 0;
              return (
              <li key={product.productId} className="py-2">
                <div className="flex justify-between gap-2">
                  <span className="text-sm font-medium text-neutral-900">{product.name}</span>
                  <span className="text-right text-sm font-semibold text-neutral-900">
                    {lineCut > 0 && (
                      <span className="block text-xs font-normal text-neutral-400 line-through">
                        {formatBRL(quantity * product.price)}
                      </span>
                    )}
                    {formatBRL(line?.total ?? quantity * product.price)}
                  </span>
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
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDiscount(editingDiscount === product.productId ? null : product.productId)}
                    className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium ${
                      draft ? "border-amber-400 bg-amber-50 text-amber-800" : "border-neutral-300 text-neutral-600"
                    }`}
                    aria-expanded={editingDiscount === product.productId}
                  >
                    <Tag className="h-3 w-3" />
                    {draft && lineCut > 0
                      ? `Desconto ${draft.type === "PERCENT" ? `${draft.raw}%` : formatBRL(lineCut)}`
                      : "Desconto"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLineDiscount(product.productId, { type: "PERCENT", raw: "100" })}
                    className="flex items-center gap-1 rounded-lg border border-neutral-300 px-2 py-1 text-xs font-medium text-neutral-600"
                    title="Dar este item de brinde (R$ 0,00) — precisa do PIN do administrativo"
                  >
                    <Gift className="h-3 w-3" />
                    Brinde
                  </button>
                  {draft && (
                    <button
                      type="button"
                      onClick={() => setLineDiscount(product.productId, null)}
                      className="text-xs text-neutral-500 underline"
                    >
                      tirar desconto
                    </button>
                  )}
                </div>
                {editingDiscount === product.productId && (
                  <DiscountEditor
                    label={`Desconto em ${product.name}`}
                    value={draft ?? { type: "AMOUNT", raw: "" }}
                    onChange={(next) => setLineDiscount(product.productId, next.raw.trim() ? next : null)}
                  />
                )}
              </li>
              );
            })}
          </ul>
        )}

        {lines.length > 0 && (
          <div className="mb-3">
            {saleDiscount ? (
              <DiscountEditor
                label="Desconto no total da venda"
                value={saleDiscount}
                onChange={(next) => {
                  setPinStep(null);
                  setSaleDiscount(next);
                }}
                onRemove={() => {
                  setPinStep(null);
                  setSaleDiscount(null);
                }}
              />
            ) : (
              <button
                type="button"
                onClick={() => setSaleDiscount({ type: "AMOUNT", raw: "" })}
                className="flex items-center gap-1 text-sm font-medium text-green-700 hover:underline"
              >
                <Tag className="h-4 w-4" />
                Dar desconto no total
              </button>
            )}
          </div>
        )}

        {priced.discountTotal > 0 && (
          <div className="mb-1 space-y-0.5 border-t border-neutral-200 pt-3 text-sm text-neutral-600">
            <p className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatBRL(priced.subtotal)}</span>
            </p>
            <p className="flex justify-between text-amber-700">
              <span>Desconto</span>
              <span>− {formatBRL(priced.discountTotal)}</span>
            </p>
          </div>
        )}
        <div
          className={`mb-4 flex items-baseline justify-between pt-3 ${priced.discountTotal > 0 ? "" : "border-t border-neutral-200"}`}
        >
          <span className="text-neutral-600">Total</span>
          <span className="text-3xl font-bold text-neutral-900">{formatBRL(total)}</span>
        </div>
        {priced.discountTotal > 0 && (
          <p className="-mt-3 mb-4 text-xs text-neutral-500">
            O desconto sai do seu ganho — o repasse à Eficaz BR não muda.
          </p>
        )}

        {lines.length > 0 && <CustomerPicker value={customer} onChange={setCustomer} />}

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

        {error && !pinStep && (
          <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}

        {pinStep && (
          <div className="mb-3 rounded-xl border-2 border-red-200 bg-red-50 p-3" role="alert">
            <p className="text-sm font-bold text-red-800">
              Você assume um prejuízo de {formatBRL(pinStep.loss)} nesta venda.
            </p>
            <p className="mb-2 text-xs text-red-700">
              O preço ficou abaixo do repasse{total === 0 ? " (brinde)" : ""}. O repasse à Eficaz BR continua o mesmo; a
              diferença sai do seu ganho. Digite o PIN do administrativo para confirmar.
            </p>
            {error && !error.startsWith("Esta venda fica abaixo") && (
              <p className="mb-2 text-xs font-semibold text-red-800">{error}</p>
            )}
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && pin.length >= 4) finish(pin);
              }}
              aria-label="PIN do administrativo"
              className="mb-2 w-full rounded-xl border border-red-300 bg-white px-3 py-2 text-center text-lg tracking-widest"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPinStep(null);
                  setError(undefined);
                }}
                className="rounded-xl border-2 border-neutral-300 bg-white px-3 py-2 text-sm font-semibold text-neutral-700"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => finish(pin)}
                disabled={isPending || pin.length < 4}
                className="rounded-xl bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {isPending ? "Conferindo..." : "Confirmar com PIN"}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => finish()}
          disabled={isPending || lines.length === 0 || !method || !!pinStep}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-4 text-lg font-bold text-white shadow hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-neutral-300"
        >
          {isPending ? "Registrando..." : `Finalizar venda${lines.length > 0 ? ` · ${formatBRL(total)}` : ""}`}
        </button>
        {lines.length > 0 && !method && (
          <p className="mt-2 text-center text-xs text-neutral-500">Escolha a forma de pagamento.</p>
        )}
      </aside>
    </div>
  );
}

/** Campo de desconto: R$ ou %, valor digitado à mão. */
function DiscountEditor({
  label,
  value,
  onChange,
  onRemove,
}: {
  label: string;
  value: DiscountDraft;
  onChange: (next: DiscountDraft) => void;
  onRemove?: () => void;
}) {
  return (
    <div className="mt-2 rounded-xl bg-neutral-50 p-2">
      <p className="mb-1 text-xs font-medium text-neutral-600">{label}</p>
      <div className="flex items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-neutral-300 text-xs font-semibold">
          {(["AMOUNT", "PERCENT"] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => onChange({ ...value, type })}
              className={value.type === type ? "bg-green-600 px-3 py-2 text-white" : "bg-white px-3 py-2 text-neutral-700"}
              aria-pressed={value.type === type}
            >
              {type === "AMOUNT" ? "R$" : "%"}
            </button>
          ))}
        </div>
        <input
          inputMode="decimal"
          autoFocus
          value={value.raw}
          onChange={(e) => onChange({ ...value, raw: e.target.value })}
          placeholder={value.type === "AMOUNT" ? "0,00" : "0"}
          aria-label={label}
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base"
        />
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-xs text-neutral-500 underline">
            tirar
          </button>
        )}
      </div>
    </div>
  );
}
