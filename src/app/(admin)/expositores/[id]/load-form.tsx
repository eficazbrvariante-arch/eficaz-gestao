"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { QrCode, Search, Trash2 } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { useRequestKey } from "@/lib/use-request-key";
import { formatBRL } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { BarcodeScannerField } from "@/components/ui/barcode-scanner-field";
import { CostValue } from "../cost-visibility";
import { loadDisplayAction } from "../actions";
import { gainMargin, parseMoneyInput, unitGain } from "@/modules/displays/transfer";

type Feedback = { error?: string; success?: string };

export type LoadableProduct = {
  id: string;
  name: string;
  internalCode: string | null;
  barcode: string | null;
  imageUrl: string | null;
  /** Nulo quando o perfil não pode ver custo (ver `canViewProductCost`). */
  costPrice: number | null;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  defaultTransfer: number | null;
  resellerPrice: number | null;
  resellerTransfer: number | null;
};

/** Uma linha da carga em montagem: o que vai, quanto e por quanto. */
type LoadLine = { product: LoadableProduct; quantity: string; price: string; transfer: string };

const MAX_RESULTS = 30;

const toText = (value: number) => value.toFixed(2).replace(".", ",");

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function findProducts(products: LoadableProduct[], term: string) {
  const q = normalize(term.trim());
  if (q.length < 2) return [];
  return products.filter(
    (p) =>
      normalize(p.name).includes(q) ||
      (p.internalCode !== null && normalize(p.internalCode).includes(q)) ||
      (p.barcode !== null && p.barcode.includes(q))
  );
}

/**
 * O QR Code pode trazer o link do produto na loja virtual
 * (`.../produto/<id>`), o id puro, o código interno ou o código de barras.
 */
function productFromScan(products: LoadableProduct[], raw: string) {
  const value = raw.trim();
  const fromUrl = value.match(/\/produtos?\/([^/?#]+)/)?.[1];
  const keys = [fromUrl, value].filter((k): k is string => !!k).map((k) => {
    try {
      return decodeURIComponent(k);
    } catch {
      return k;
    }
  });
  for (const key of keys) {
    const lower = key.toLowerCase();
    const found = products.find(
      (p) => p.id === key || p.barcode === key || (p.internalCode !== null && p.internalCode.toLowerCase() === lower)
    );
    if (found) return found;
  }
  return null;
}

function newLine(product: LoadableProduct): LoadLine {
  const price = product.resellerPrice ?? product.defaultPrice ?? product.salePrice;
  const transfer = product.resellerTransfer ?? product.defaultTransfer;
  return { product, quantity: "1", price: toText(price), transfer: transfer !== null ? toText(transfer) : "" };
}

/** Confere uma linha; devolve os números prontos ou o motivo do problema. */
function checkLine(line: LoadLine) {
  const quantity = Number(line.quantity);
  const price = parseMoneyInput(line.price);
  const transfer = parseMoneyInput(line.transfer);
  let error: string | null = null;
  if (!Number.isInteger(quantity) || quantity < 1) error = "Informe a quantidade";
  else if (quantity > line.product.stockQty) error = `Só tem ${line.product.stockQty} na loja`;
  else if (price === null || price <= 0) error = "Informe o preço de venda";
  else if (line.transfer.trim() === "" || transfer === null) error = "Informe o repasse";
  else if (transfer > price) error = "Repasse maior que o preço de venda";
  return { quantity, price, transfer, error };
}

function ProductThumb({ url }: { url: string | null }) {
  return (
    <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-surface-hover">
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-contain" loading="lazy" />
      ) : (
        <span className="text-[9px] text-text-secondary">sem foto</span>
      )}
    </div>
  );
}

/**
 * Carga: tira do estoque da loja e pendura no expositor. A busca funciona
 * igual à do PDV (nome, código ou código de barras, com foto e caixinha para
 * marcar vários). Cada produto escolhido vira uma linha com quantidade, preço
 * de venda e repasse — sugeridos pela tabela (revendedor → padrão → loja) e
 * editáveis na hora.
 */
/** Carga já montada ao abrir: vinda de um pedido de reposição ou da sugestão. */
export type LoadPrefill = {
  label: string;
  restockRequestId?: string;
  /** Preço/repasse atuais do produto no expositor, quando já está nele. */
  items: { productId: string; quantity: number; unitPrice?: number; transferPrice?: number }[];
};

function prefillLines(products: LoadableProduct[], prefill?: LoadPrefill): LoadLine[] {
  if (!prefill) return [];
  const byId = new Map(products.map((p) => [p.id, p]));
  return prefill.items.flatMap(({ productId, quantity, unitPrice, transferPrice }) => {
    const product = byId.get(productId);
    if (!product || quantity < 1) return [];
    const line = newLine(product);
    return [
      {
        ...line,
        quantity: String(Math.min(quantity, product.stockQty)),
        price: unitPrice !== undefined ? toText(unitPrice) : line.price,
        transfer: line.transfer === "" && transferPrice !== undefined ? toText(transferPrice) : line.transfer,
      },
    ];
  });
}

export function LoadForm({
  displayId,
  products,
  resellerName,
  canOverrideBlock = false,
  prefill,
}: {
  displayId: string;
  products: LoadableProduct[];
  /** Nulo quando o expositor ainda não está em nenhum ponto. */
  resellerName: string | null;
  /** Admin pode liberar a carga de revendedor bloqueado (inadimplência/limite), confirmando. */
  canOverrideBlock?: boolean;
  prefill?: LoadPrefill;
}) {
  const router = useRouter();
  const { key, renew } = useRequestKey();
  const searchRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lines, setLines] = useState<LoadLine[]>(() => prefillLines(products, prefill));
  const [restockRequestId, setRestockRequestId] = useState(prefill?.restockRequestId);
  const missingFromPrefill = prefill ? prefill.items.filter((i) => !products.some((p) => p.id === i.productId)).length : 0;
  const [saveAsResellerPrice, setSaveAsResellerPrice] = useState(true);
  const [feedback, setFeedback] = useState<Feedback>({});
  const [isPending, startTransition] = useTransition();

  const showCost = products.some((p) => p.costPrice !== null);
  const inLoad = useMemo(() => new Set(lines.map((l) => l.product.id)), [lines]);

  const matches = useMemo(() => findProducts(products, term), [products, term]);
  const results = matches.slice(0, MAX_RESULTS);

  // Fecha a lista ao clicar fora da busca.
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  function addProducts(toAdd: LoadableProduct[]) {
    setFeedback({});
    setLines((current) => {
      const have = new Set(current.map((l) => l.product.id));
      return [...current, ...toAdd.filter((p) => !have.has(p.id)).map(newLine)];
    });
    setSelected(new Set());
    setTerm("");
    setOpen(false);
    searchRef.current?.focus();
  }

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Enter / leitor: código de barras ou código interno exato entra direto. */
  function runSearch(value = term) {
    const q = value.trim();
    if (!q) return;
    const exact = productFromScan(products, q);
    if (exact) {
      addProducts([exact]);
      return;
    }
    setTerm(q);
    setOpen(true);
    if (normalize(q).length >= 2 && findProducts(products, q).length === 0) {
      setFeedback({ error: `Nenhum produto com estoque na loja encontrado para "${q}".` });
    }
  }

  function updateLine(id: string, patch: Partial<Omit<LoadLine, "product">>) {
    setLines((current) => current.map((l) => (l.product.id === id ? { ...l, ...patch } : l)));
  }

  const checked = lines.map((line) => ({ line, ...checkLine(line) }));
  const hasErrors = checked.some((c) => c.error);
  const changesResellerPrice =
    !!resellerName &&
    checked.some(
      (c) =>
        !c.error && (c.price !== c.line.product.resellerPrice || c.transfer !== c.line.product.resellerTransfer)
    );
  const totals = checked.reduce(
    (acc, c) => {
      if (c.error || c.price === null || c.transfer === null) return acc;
      acc.units += c.quantity;
      acc.total += c.quantity * c.price;
      acc.gain += c.quantity * unitGain(c.price, c.transfer);
      return acc;
    },
    { units: 0, total: 0, gain: 0 }
  );

  function submit() {
    if (lines.length === 0 || hasErrors) return;
    setFeedback({});
    startTransition(async () => {
      const failed: LoadLine[] = [];
      const errors: string[] = [];
      let sent = 0;
      // null = ainda não perguntou; a confirmação vale para a carga inteira.
      let override: boolean | null = null;
      for (const c of checked) {
        const payload = {
          productId: c.line.product.id,
          quantity: c.quantity,
          unitPrice: c.price!,
          transferPrice: c.transfer!,
          restockRequestId,
          saveAsResellerPrice:
            !!resellerName &&
            saveAsResellerPrice &&
            (c.price !== c.line.product.resellerPrice || c.transfer !== c.line.product.resellerTransfer),
        };
        let result = await loadDisplayAction(displayId, { ...payload, overrideBlock: override === true }, `${key}:${payload.productId}`);
        if (result.error?.startsWith("Reposição bloqueada") && canOverrideBlock && override === null) {
          override = window.confirm(`${result.error}

Liberar esta carga mesmo assim? Fica registrado na auditoria.`);
          if (override) result = await loadDisplayAction(displayId, { ...payload, overrideBlock: true }, `${key}:${payload.productId}`);
        }
        if (result.error) {
          failed.push(c.line);
          errors.push(`${c.line.product.name}: ${result.error}`);
        } else {
          sent += 1;
        }
      }
      setLines(failed);
      renew();
      if (failed.length === 0) setRestockRequestId(undefined);
      setFeedback({
        success: sent > 0 ? `${sent} produto(s) enviados para o expositor.` : undefined,
        error: errors.length > 0 ? `Não enviados — ${errors.join(" · ")}` : undefined,
      });
      if (sent > 0) router.refresh();
    });
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      {prefill && restockRequestId !== undefined && (
        <p className="mb-3 rounded-md bg-info/10 px-3 py-2 text-sm text-info">
          {prefill.label} — confira as quantidades antes de enviar; o pedido é marcado como parcial ou atendido
          sozinho.
          {missingFromPrefill > 0 && ` ${missingFromPrefill} produto(s) do pedido estão sem estoque na loja.`}
        </p>
      )}
      {prefill && !prefill.restockRequestId && lines.length > 0 && (
        <p className="mb-3 rounded-md bg-info/10 px-3 py-2 text-sm text-info">
          {prefill.label} — nada é enviado sem você confirmar no botão abaixo.
        </p>
      )}

      <div ref={searchBoxRef} className="relative mb-3">
        <label htmlFor="load-search" className="mb-1 block text-sm font-medium text-foreground">
          Produto da loja
        </label>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
            <Input
              id="load-search"
              ref={searchRef}
              autoComplete="off"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setOpen(true);
              }}
              onFocus={() => setOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  runSearch();
                }
                if (e.key === "Escape") setOpen(false);
              }}
              placeholder="Produto, código ou código de barras"
              className="h-11 pl-9 text-base"
            />
          </div>
          <BarcodeScannerField
            label="Ler QR Code"
            icon={<QrCode className="size-4" />}
            onScanned={(value) => {
              const found = productFromScan(products, value);
              if (found) {
                addProducts([found]);
                return;
              }
              if (/^https?:\/\//i.test(value.trim())) {
                setFeedback({ error: "Esse QR Code não é de um produto com estoque na loja." });
                return;
              }
              setTerm(value);
              runSearch(value);
            }}
            className="h-11"
          />
        </div>

        {open && results.length > 0 && (
          <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-96 divide-y divide-border overflow-y-auto rounded-md border border-border bg-surface shadow-lg">
            {results.map((p) => {
              const already = inLoad.has(p.id);
              const price = p.resellerPrice ?? p.defaultPrice ?? p.salePrice;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => !already && addProducts([p])}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !already) addProducts([p]);
                  }}
                  className={clsx("p-3", already ? "opacity-60" : "cursor-pointer hover:bg-surface-hover")}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <label
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="-m-2 flex h-11 w-9 shrink-0 cursor-pointer items-center justify-center p-2"
                      title="Marcar para adicionar junto com outros"
                    >
                      <input
                        type="checkbox"
                        checked={already || selected.has(p.id)}
                        disabled={already}
                        onChange={() => toggleSelected(p.id)}
                        aria-label={`Selecionar ${p.name}`}
                        className="h-5 w-5 cursor-pointer accent-current"
                      />
                    </label>
                    <ProductThumb url={p.imageUrl} />
                    <div className="min-w-[140px] flex-1">
                      <p className="text-sm font-medium text-foreground">
                        {p.name}
                        <span className="mx-1.5 text-text-secondary">|</span>
                        <span className="whitespace-nowrap font-semibold text-brand">{formatBRL(price)}</span>
                      </p>
                      <p className="text-xs text-text-secondary">
                        {p.internalCode ?? "sem código"} · {p.stockQty} na loja
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-3">
                      {already ? (
                        <span className="text-xs text-text-secondary">Na carga</span>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            addProducts([p]);
                          }}
                          className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90"
                        >
                          Adicionar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {matches.length > results.length && (
              <p className="bg-warning/10 px-3 py-2 text-xs text-warning">
                Mostrando {results.length} de {matches.length} — digite mais pra refinar (ex.: a marca ou o modelo).
              </p>
            )}
            {selected.size > 0 && (
              <div className="sticky bottom-0 flex items-center justify-between gap-2 border-t border-border bg-surface px-3 py-2">
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="text-xs text-text-secondary hover:underline"
                >
                  Limpar seleção
                </button>
                <button
                  type="button"
                  onClick={() => addProducts(products.filter((p) => selected.has(p.id)))}
                  className="rounded-md bg-brand px-3 py-1.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  Adicionar {selected.size} selecionado(s)
                </button>
              </div>
            )}
          </div>
        )}
        {open && term.trim().length >= 2 && results.length === 0 && (
          <p className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-secondary shadow-lg">
            Nenhum produto com estoque na loja encontrado.
          </p>
        )}
      </div>

      {lines.length === 0 ? (
        <p className="mb-3 rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-text-secondary">
          Busque e adicione os produtos que vão para o expositor. Dá para marcar vários de uma vez na caixinha.
        </p>
      ) : (
        <ul className="mb-3 divide-y divide-border rounded-lg border border-border">
          {checked.map(({ line, price, transfer, error }) => {
            const p = line.product;
            const gain = price !== null && price > 0 && transfer !== null && transfer <= price ? { price, transfer } : null;
            const margin =
              p.costPrice && price && price > 0 ? Math.round(((price - p.costPrice) / price) * 1000) / 10 : null;
            return (
              <li key={p.id} className="p-3">
                <div className="mb-2 flex items-center gap-3">
                  <ProductThumb url={p.imageUrl} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
                    <p className="text-xs text-text-secondary">
                      {p.stockQty} na loja
                      {showCost && p.costPrice !== null && <> · custo <CostValue>{formatBRL(p.costPrice)}</CostValue></>}
                      {" · "}padrão {p.defaultPrice !== null ? formatBRL(p.defaultPrice) : "—"} /{" "}
                      {p.defaultTransfer !== null ? formatBRL(p.defaultTransfer) : "—"}
                      {resellerName && (p.resellerPrice !== null || p.resellerTransfer !== null) && (
                        <>
                          {" · "}
                          {resellerName} {p.resellerPrice !== null ? formatBRL(p.resellerPrice) : "—"} /{" "}
                          {p.resellerTransfer !== null ? formatBRL(p.resellerTransfer) : "—"}
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLines((current) => current.filter((l) => l.product.id !== p.id))}
                    className="rounded-md p-2 text-text-secondary hover:bg-surface-hover hover:text-danger"
                    aria-label={`Tirar ${p.name} da carga`}
                    title="Tirar da carga"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-xs text-text-secondary">
                    Quantidade
                    <Input
                      type="number"
                      min="1"
                      max={p.stockQty}
                      value={line.quantity}
                      onChange={(e) => updateLine(p.id, { quantity: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-text-secondary">
                    Preço de venda
                    <Input
                      inputMode="decimal"
                      value={line.price}
                      onChange={(e) => updateLine(p.id, { price: e.target.value })}
                    />
                  </label>
                  <label className="text-xs text-text-secondary">
                    Repasse à loja
                    <Input
                      inputMode="decimal"
                      value={line.transfer}
                      placeholder="R$ por unidade"
                      onChange={(e) => updateLine(p.id, { transfer: e.target.value })}
                      className={line.transfer && transfer !== null && price !== null && transfer > price ? "border-danger" : undefined}
                    />
                  </label>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 text-xs">
                  {error ? (
                    <span className="text-danger">{error}</span>
                  ) : (
                    gain && (
                      <span className="text-success">
                        Ganho do revendedor: {formatBRL(unitGain(gain.price, gain.transfer))} (
                        {gainMargin(gain.price, gain.transfer).toLocaleString("pt-BR")}%)
                      </span>
                    )
                  )}
                  {margin !== null && (
                    <span className={margin < 0 ? "text-danger" : "text-text-secondary"}>
                      Margem sobre o custo: <CostValue>{margin.toLocaleString("pt-BR")}%</CostValue>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {lines.length > 0 && (
        <p className="mb-3 text-sm text-text-secondary">
          {lines.length} produto(s) · {totals.units} unidade(s) · {formatBRL(totals.total)} em venda ·{" "}
          <span className="font-semibold text-success">{formatBRL(totals.gain)} de ganho do revendedor</span>
        </p>
      )}

      {changesResellerPrice && (
        <label className="mb-3 flex items-start gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={saveAsResellerPrice}
            onChange={(e) => setSaveAsResellerPrice(e.target.checked)}
          />
          <span>
            Guardar preço de venda e repasse como os de {resellerName} para estes produtos (próximas cargas já vêm
            com eles)
          </span>
        </label>
      )}

      <Button type="button" variant="brand" onClick={submit} disabled={isPending || lines.length === 0 || hasErrors}>
        {isPending
          ? "Enviando..."
          : lines.length > 1
            ? `Enviar ${lines.length} produtos para o expositor`
            : "Enviar para o expositor"}
      </Button>
      <p className="mt-2 text-xs text-text-secondary">
        As quantidades saem do estoque da loja agora e passam a contar como mercadoria no expositor.
      </p>
    </div>
  );
}
