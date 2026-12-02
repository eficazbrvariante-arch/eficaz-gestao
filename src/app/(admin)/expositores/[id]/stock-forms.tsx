"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  loadDisplayAction,
  receiveSettlementAction,
  returnFromDisplayAction,
  setDisplayRetiredAction,
  settleDisplayAction,
  updateDisplayItemPriceAction,
} from "../actions";
import { PAYMENT_LABELS } from "../labels";
import { gainMargin, parseMoneyInput, round2, summarizeLines, unitGain } from "@/modules/displays/transfer";

type Feedback = { error?: string; success?: string };

export type LoadableProduct = {
  id: string;
  name: string;
  /** Nulo quando o perfil não pode ver custo (ver `canViewProductCost`). */
  costPrice: number | null;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  defaultTransfer: number | null;
  resellerPrice: number | null;
  resellerTransfer: number | null;
};

const toText = (value: number) => value.toFixed(2).replace(".", ",");

function parseMoney(raw: string) {
  const value = parseMoneyInput(raw);
  return value !== null && value > 0 ? value : null;
}

function PriceInfo({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={highlight ? "rounded-md bg-brand/10 px-2 py-1" : "px-2 py-1"}>
      <p className="text-xs text-text-muted">{label}</p>
      <p className={highlight ? "font-semibold text-brand" : "font-medium text-foreground"}>{value}</p>
    </div>
  );
}

/**
 * Carga: tira do estoque da loja e pendura no expositor. O preço vem
 * sugerido pela tabela (preço do revendedor → padrão de revendedor → loja) e
 * pode ser trocado na hora — e, se quiser, guardado como o preço deste
 * revendedor para as próximas cargas.
 */
export function LoadForm({
  displayId,
  products,
  resellerName,
}: {
  displayId: string;
  products: LoadableProduct[];
  /** Nulo quando o expositor ainda não está em nenhum ponto. */
  resellerName: string | null;
}) {
  const router = useRouter();
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [transferPrice, setTransferPrice] = useState("");
  const [saveAsResellerPrice, setSaveAsResellerPrice] = useState(true);
  const [feedback, setFeedback] = useState<Feedback>({});
  const [isPending, startTransition] = useTransition();

  const options = useMemo(
    () =>
      products.map((p) => ({
        value: p.id,
        label: `${p.name} · ${p.stockQty} na loja`,
      })),
    [products]
  );
  const product = products.find((p) => p.id === productId) ?? null;
  const typedPrice = parseMoney(unitPrice);
  const typedTransfer = parseMoneyInput(transferPrice);
  const transferInvalid =
    transferPrice.trim() === "" || typedTransfer === null || (typedPrice !== null && typedTransfer > typedPrice);
  const showCost = products.some((p) => p.costPrice !== null);
  const margin =
    product && product.costPrice && typedPrice
      ? Math.round(((typedPrice - product.costPrice) / typedPrice) * 1000) / 10
      : null;
  const changesResellerPrice =
    !!resellerName &&
    !!product &&
    typedPrice !== null &&
    (typedPrice !== product.resellerPrice || typedTransfer !== product.resellerTransfer);

  function pick(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    if (p) {
      const suggested = p.resellerPrice ?? p.defaultPrice ?? p.salePrice;
      setUnitPrice(toText(suggested));
      const transfer = p.resellerTransfer ?? p.defaultTransfer;
      setTransferPrice(transfer !== null ? toText(transfer) : "");
    }
  }

  function submit() {
    if (typedPrice === null || typedTransfer === null) return;
    setFeedback({});
    startTransition(async () => {
      const result = await loadDisplayAction(displayId, {
        productId,
        quantity: Number(quantity),
        unitPrice: typedPrice,
        transferPrice: typedTransfer,
        saveAsResellerPrice: changesResellerPrice && saveAsResellerPrice,
      });
      setFeedback(result);
      if (result.success) {
        setProductId("");
        setQuantity("1");
        setUnitPrice("");
        setTransferPrice("");
        router.refresh();
      }
    });
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <div className="mb-3">
        <Label htmlFor="load-product">Produto da loja</Label>
        <SearchableSelect id="load-product" value={productId} onChange={pick} options={options} />
      </div>

      {product && (
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-border p-2 text-sm sm:grid-cols-4">
          {showCost && (
            <PriceInfo label="Custo" value={product.costPrice !== null ? formatBRL(product.costPrice) : "—"} />
          )}
          <PriceInfo label="Preço na loja" value={formatBRL(product.salePrice)} />
          <PriceInfo
            label="Padrão (venda / repasse)"
            value={`${product.defaultPrice !== null ? formatBRL(product.defaultPrice) : "—"} / ${product.defaultTransfer !== null ? formatBRL(product.defaultTransfer) : "—"}`}
            highlight={product.resellerPrice === null && product.defaultPrice !== null}
          />
          {resellerName && (
            <PriceInfo
              label={`${resellerName} (venda / repasse)`}
              value={`${product.resellerPrice !== null ? formatBRL(product.resellerPrice) : "—"} / ${product.resellerTransfer !== null ? formatBRL(product.resellerTransfer) : "—"}`}
              highlight={product.resellerPrice !== null || product.resellerTransfer !== null}
            />
          )}
        </div>
      )}

      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="load-qty">Quantidade</Label>
          <Input
            id="load-qty"
            type="number"
            min="1"
            max={product?.stockQty}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="load-price">Preço de venda</Label>
          <Input
            id="load-price"
            inputMode="decimal"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
            className={unitPrice && typedPrice === null ? "border-danger" : undefined}
          />
          {margin !== null && (
            <p className={margin < 0 ? "mt-1 text-xs text-danger" : "mt-1 text-xs text-success"}>
              Margem sobre o custo: {margin.toLocaleString("pt-BR")}%
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="load-transfer">Repasse à loja</Label>
          <Input
            id="load-transfer"
            inputMode="decimal"
            value={transferPrice}
            placeholder="R$ por unidade"
            onChange={(e) => setTransferPrice(e.target.value)}
            className={transferPrice && transferInvalid ? "border-danger" : undefined}
          />
          {typedPrice !== null && typedTransfer !== null && typedTransfer <= typedPrice && (
            <p className="mt-1 text-xs text-success">
              Ganho do revendedor: {formatBRL(unitGain(typedPrice, typedTransfer))} (
              {gainMargin(typedPrice, typedTransfer).toLocaleString("pt-BR")}%)
            </p>
          )}
          {typedPrice !== null && typedTransfer !== null && typedTransfer > typedPrice && (
            <p className="mt-1 text-xs text-danger">O repasse não pode passar do preço de venda.</p>
          )}
        </div>
      </div>

      {changesResellerPrice && (
        <label className="mb-3 flex items-start gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={saveAsResellerPrice}
            onChange={(e) => setSaveAsResellerPrice(e.target.checked)}
          />
          <span>
            Guardar preço de venda e repasse como os de {resellerName} para este produto (próximas cargas já
            vêm com eles)
          </span>
        </label>
      )}

      <Button
        type="button"
        variant="brand"
        onClick={submit}
        disabled={isPending || !productId || !quantity || typedPrice === null || transferInvalid}
      >
        {isPending ? "Enviando..." : "Enviar para o expositor"}
      </Button>
      <p className="mt-2 text-xs text-text-muted">
        A quantidade sai do estoque da loja agora e passa a contar como mercadoria no expositor.
      </p>
    </div>
  );
}

export type DisplayItemRow = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  /** Repasse que vale hoje (ver `transfer.ts`). */
  transferPrice: number;
};

export type PendingPdvSummary = { count: number; units: number; total: number; transfer: number; gain: number };

/**
 * Visita / acerto. Entra no acerto:
 *   - o que o revendedor vendeu no PDV do portal desde o último acerto;
 *   - o que faltar na contagem sem venda registrada (cobrado pelo repasse).
 * O valor a receber é o repasse; o ganho do revendedor fica com ele.
 */
export function SettlementForm({
  displayId,
  items,
  pendingPdv,
}: {
  displayId: string;
  items: DisplayItemRow[];
  pendingPdv: PendingPdvSummary;
}) {
  const router = useRouter();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [paymentMethod, setPaymentMethod] = useState("");
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState<Feedback>({});
  const [isPending, startTransition] = useTransition();

  const rows = items.map((item) => {
    const raw = counts[item.productId];
    const remaining = raw === undefined || raw === "" ? item.quantity : Number(raw);
    const missing = Number.isFinite(remaining) ? Math.max(0, item.quantity - remaining) : 0;
    return {
      ...item,
      raw,
      remaining,
      missing,
      invalid: !Number.isFinite(remaining) || remaining < 0 || remaining > item.quantity,
    };
  });
  // Mesma conta do servidor (`settleDisplay`).
  const unregistered = summarizeLines(
    rows.map((r) => ({ quantity: r.missing, unitPrice: r.unitPrice, transferPrice: r.transferPrice }))
  );
  const gross = round2(pendingPdv.total + unregistered.total);
  const transfer = round2(pendingPdv.transfer + unregistered.transfer);
  const gain = round2(gross - transfer);
  const hasInvalid = rows.some((r) => r.invalid);
  const nothing = pendingPdv.count === 0 && unregistered.units === 0;

  function submit() {
    setFeedback({});
    startTransition(async () => {
      const result = await settleDisplayAction(displayId, {
        counts: rows.map((r) => ({ productId: r.productId, remaining: r.remaining })),
        paymentMethod: paymentMethod as "" | "CASH" | "PIX" | "DEBIT" | "CREDIT",
        notes,
      });
      setFeedback(result);
      if (result.success) {
        setCounts({});
        setPaymentMethod("");
        setNotes("");
        router.refresh();
      }
    });
  }

  if (items.length === 0 && pendingPdv.count === 0) {
    return <p className="text-sm text-text-muted">O expositor está vazio — faça uma carga primeiro.</p>;
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />

      <div className="mb-4 rounded-lg border border-border p-3 text-sm">
        <p className="font-medium text-foreground">Vendas no PDV do portal desde o último acerto</p>
        {pendingPdv.count === 0 ? (
          <p className="text-text-muted">Nenhuma.</p>
        ) : (
          <p className="text-text-secondary">
            {pendingPdv.count} venda(s) · {pendingPdv.units} un. · {formatBRL(pendingPdv.total)} vendido · repasse{" "}
            <span className="font-medium text-foreground">{formatBRL(pendingPdv.transfer)}</span>
          </p>
        )}
      </div>

      {items.length > 0 && (
        <div className="mb-4 overflow-x-auto">
          <p className="mb-1 text-sm font-medium text-foreground">Conferência do expositor</p>
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-text-muted">
              <tr>
                <th className="py-2 pr-2 font-medium">Produto</th>
                <th className="py-2 pr-2 text-right font-medium">Sistema</th>
                <th className="py-2 pr-2 text-right font-medium">Contei</th>
                <th className="py-2 text-right font-medium">Sem registro</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.productId} className="border-b border-border last:border-0">
                  <td className="py-2 pr-2 text-foreground">
                    {r.name}
                    <span className="block text-xs text-text-muted">
                      venda {formatBRL(r.unitPrice)} · repasse {formatBRL(r.transferPrice)}
                    </span>
                  </td>
                  <td className="py-2 pr-2 text-right text-text-secondary">{r.quantity}</td>
                  <td className="py-2 pr-2 text-right">
                    <Input
                      type="number"
                      min="0"
                      max={r.quantity}
                      placeholder={String(r.quantity)}
                      value={r.raw ?? ""}
                      onChange={(e) => setCounts((c) => ({ ...c, [r.productId]: e.target.value }))}
                      className={r.invalid ? "ml-auto w-20 border-danger text-right" : "ml-auto w-20 text-right"}
                      aria-label={`Contagem de ${r.name}`}
                    />
                  </td>
                  <td className={r.missing > 0 ? "py-2 text-right font-medium text-warning" : "py-2 text-right text-text-muted"}>
                    {r.missing}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-text-muted">
            O sistema já desconta as vendas do PDV. Se faltar produto na contagem, a diferença entra como vendida sem
            registro, pelo valor de repasse.
          </p>
        </div>
      )}

      <div className="mb-4 rounded-lg bg-surface-hover p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-text-muted">Vendido ({pendingPdv.units + unregistered.units} un.)</span>
          <span className="text-foreground">{formatBRL(gross)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-text-muted">Ganho do revendedor</span>
          <span className="text-foreground">− {formatBRL(gain)}</span>
        </div>
        <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold">
          <span className="text-foreground">Repasse a receber</span>
          <span className="text-success">{formatBRL(transfer)}</span>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="settle-method">Recebimento</Label>
          <Select id="settle-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
            <option value="">Receber depois (fica pendente)</option>
            {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                Recebido agora — {label}
              </option>
            ))}
          </Select>
          {paymentMethod === "CASH" && (
            <p className="mt-1 text-xs text-text-muted">Entra como suprimento no caixa aberto.</p>
          )}
        </div>
        <div>
          <Label htmlFor="settle-notes">Observação</Label>
          <Input id="settle-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <Button type="button" variant="brand" onClick={submit} disabled={isPending || hasInvalid || nothing}>
        {isPending ? "Registrando..." : "Registrar acerto"}
      </Button>
      <p className="mt-2 text-xs text-text-muted">
        {nothing
          ? "Nada para acertar: nenhuma venda no PDV e a contagem bate com o sistema."
          : "Deixe em branco o que bate com o sistema. Para repor, registre o acerto e depois faça uma nova carga."}
      </p>
    </div>
  );
}

/** Botão compacto para recolher mercadoria de volta à loja. */
export function ReturnItemButton({
  displayId,
  productId,
  max,
}: {
  displayId: string;
  productId: string;
  max: number;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function onClick() {
    const answer = window.prompt(`Quantas unidades voltam para a loja? (máx. ${max})`, String(max));
    if (!answer) return;
    const quantity = Number(answer);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > max) {
      window.alert("Quantidade inválida.");
      return;
    }
    startTransition(async () => {
      const result = await returnFromDisplayAction(displayId, { productId, quantity });
      if (result.error) window.alert(result.error);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isPending}
      className="text-sm text-text-secondary hover:underline disabled:opacity-50"
    >
      {isPending ? "..." : "Recolher"}
    </button>
  );
}

/**
 * Editar preço de venda e repasse de um produto que já está no expositor —
 * vale para as próximas vendas. Pode guardar como os valores combinados com o
 * revendedor, para as próximas cargas.
 */
export function EditItemPriceButton({
  displayId,
  productId,
  productName,
  unitPrice,
  transferPrice,
  resellerName,
}: {
  displayId: string;
  productId: string;
  productName: string;
  unitPrice: number;
  /** Nulo = ainda sem repasse definido. */
  transferPrice: number | null;
  resellerName: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState("");
  const [transfer, setTransfer] = useState("");
  const [saveAsResellerPrice, setSaveAsResellerPrice] = useState(true);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const typedPrice = parseMoney(price);
  const typedTransfer = parseMoneyInput(transfer);
  const invalid =
    typedPrice === null || typedTransfer === null || transfer.trim() === "" || typedTransfer > typedPrice;
  const unchanged = typedPrice === unitPrice && typedTransfer === transferPrice;

  function open() {
    setPrice(toText(unitPrice));
    setTransfer(transferPrice !== null ? toText(transferPrice) : "");
    setError(undefined);
    setEditing(true);
  }

  function save() {
    if (invalid || typedPrice === null || typedTransfer === null) return;
    setError(undefined);
    startTransition(async () => {
      const result = await updateDisplayItemPriceAction(displayId, {
        productId,
        unitPrice: typedPrice,
        transferPrice: typedTransfer,
        saveAsResellerPrice: !!resellerName && saveAsResellerPrice,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setEditing(false);
      router.refresh();
    });
  }

  if (!editing) {
    return (
      <button type="button" onClick={open} className="text-sm font-medium text-brand hover:underline">
        Editar
      </button>
    );
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") save();
    if (e.key === "Escape") setEditing(false);
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-end justify-end gap-2">
        <label className="text-left text-xs text-text-muted">
          Venda
          <Input
            inputMode="decimal"
            value={price}
            autoFocus
            onChange={(e) => setPrice(e.target.value)}
            onKeyDown={onKeyDown}
            className={price && typedPrice === null ? "w-24 border-danger py-1 text-right" : "w-24 py-1 text-right"}
            aria-label={`Novo preço de venda de ${productName}`}
          />
        </label>
        <label className="text-left text-xs text-text-muted">
          Repasse
          <Input
            inputMode="decimal"
            value={transfer}
            onChange={(e) => setTransfer(e.target.value)}
            onKeyDown={onKeyDown}
            className={transfer && invalid ? "w-24 border-danger py-1 text-right" : "w-24 py-1 text-right"}
            aria-label={`Novo repasse de ${productName}`}
          />
        </label>
        <button
          type="button"
          onClick={save}
          disabled={isPending || invalid || unchanged}
          className="pb-1.5 text-sm font-medium text-brand hover:underline disabled:text-text-muted disabled:no-underline"
        >
          {isPending ? "..." : "Salvar"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="pb-1.5 text-sm text-text-secondary hover:underline"
        >
          Cancelar
        </button>
      </div>
      {!invalid && typedPrice !== null && typedTransfer !== null && (
        <span className="text-xs text-success">Ganho do revendedor: {formatBRL(unitGain(typedPrice, typedTransfer))}</span>
      )}
      {resellerName && (
        <label className="flex items-center gap-1 text-xs text-text-muted">
          <input
            type="checkbox"
            checked={saveAsResellerPrice}
            onChange={(e) => setSaveAsResellerPrice(e.target.checked)}
          />
          Guardar como valores de {resellerName} nas próximas cargas
        </label>
      )}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

export function ReceiveSettlementForm({ settlementId }: { settlementId: string }) {
  const router = useRouter();
  const [method, setMethod] = useState("PIX");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    setError(undefined);
    startTransition(async () => {
      const result = await receiveSettlementAction(settlementId, { paymentMethod: method });
      if (result.error) setError(result.error);
      else router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Select value={method} onChange={(e) => setMethod(e.target.value)} className="w-28 py-1">
        {Object.entries(PAYMENT_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <Button type="button" variant="secondary" fullWidth={false} onClick={submit} disabled={isPending} className="py-1">
        {isPending ? "..." : "Receber"}
      </Button>
      {error && <p className="w-full text-right text-xs text-danger">{error}</p>}
    </div>
  );
}

export function RetireDisplayButton({ displayId, retired }: { displayId: string; retired: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function onClick() {
    if (!retired && !window.confirm("Aposentar este expositor? Ele sai do ponto e some das operações.")) return;
    startTransition(async () => {
      const result = await setDisplayRetiredAction(displayId, !retired);
      if (result.error) window.alert(result.error);
      router.refresh();
    });
  }

  return (
    <Button type="button" variant={retired ? "secondary" : "ghost"} fullWidth={false} onClick={onClick} disabled={isPending}>
      {retired ? "Reativar expositor" : "Aposentar expositor"}
    </Button>
  );
}
