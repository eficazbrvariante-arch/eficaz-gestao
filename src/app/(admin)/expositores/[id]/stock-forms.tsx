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
import { formatCommissionRule, lineCommission, type CommissionRule } from "@/modules/displays/commission";

type Feedback = { error?: string; success?: string };

export type LoadableProduct = {
  id: string;
  name: string;
  /** Nulo quando o perfil não pode ver custo (ver `canViewProductCost`). */
  costPrice: number | null;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  resellerPrice: number | null;
};

function parseMoney(raw: string) {
  const text = raw.trim();
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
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
  const showCost = products.some((p) => p.costPrice !== null);
  const margin =
    product && product.costPrice && typedPrice
      ? Math.round(((typedPrice - product.costPrice) / typedPrice) * 1000) / 10
      : null;
  const changesResellerPrice =
    !!resellerName && !!product && typedPrice !== null && typedPrice !== product.resellerPrice;

  function pick(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    if (p) {
      const suggested = p.resellerPrice ?? p.defaultPrice ?? p.salePrice;
      setUnitPrice(suggested.toFixed(2).replace(".", ","));
    }
  }

  function submit() {
    if (typedPrice === null) return;
    setFeedback({});
    startTransition(async () => {
      const result = await loadDisplayAction(displayId, {
        productId,
        quantity: Number(quantity),
        unitPrice: typedPrice,
        saveAsResellerPrice: changesResellerPrice && saveAsResellerPrice,
      });
      setFeedback(result);
      if (result.success) {
        setProductId("");
        setQuantity("1");
        setUnitPrice("");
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
            label="Padrão revendedor"
            value={product.defaultPrice !== null ? formatBRL(product.defaultPrice) : "—"}
            highlight={product.resellerPrice === null && product.defaultPrice !== null}
          />
          {resellerName && (
            <PriceInfo
              label={`Preço ${resellerName}`}
              value={product.resellerPrice !== null ? formatBRL(product.resellerPrice) : "—"}
              highlight={product.resellerPrice !== null}
            />
          )}
        </div>
      )}

      <div className="mb-3 grid grid-cols-2 gap-3">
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
          <Label htmlFor="load-price">Valor para {resellerName ?? "o revendedor"}</Label>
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
            Guardar {unitPrice} como preço de {resellerName} para este produto (próximas cargas já vêm com
            ele)
          </span>
        </label>
      )}

      <Button
        type="button"
        variant="brand"
        onClick={submit}
        disabled={isPending || !productId || !quantity || typedPrice === null}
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
  /** Regra de comissão que vale para este produto (ver `commission.ts`). */
  commission: CommissionRule;
};

/**
 * Visita: o operador conta o que sobrou de cada produto. A diferença é o que
 * vendeu; o valor líquido já sai com a comissão do revendedor descontada.
 */
export function SettlementForm({
  displayId,
  items,
}: {
  displayId: string;
  items: DisplayItemRow[];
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
    const sold = Number.isFinite(remaining) ? Math.max(0, item.quantity - remaining) : 0;
    return { ...item, raw, remaining, sold, invalid: !Number.isFinite(remaining) || remaining < 0 || remaining > item.quantity };
  });
  const gross = rows.reduce((acc, r) => acc + r.sold * r.unitPrice, 0);
  // Mesma conta do servidor (`settleDisplay`): produto a produto.
  const commission =
    Math.round(rows.reduce((acc, r) => acc + lineCommission(r.commission, r.unitPrice, r.sold), 0) * 100) / 100;
  const net = gross - commission;
  const soldUnits = rows.reduce((acc, r) => acc + r.sold, 0);
  const hasInvalid = rows.some((r) => r.invalid);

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

  if (items.length === 0) {
    return <p className="text-sm text-text-muted">O expositor está vazio — faça uma carga primeiro.</p>;
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <div className="mb-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-text-muted">
            <tr>
              <th className="py-2 pr-2 font-medium">Produto</th>
              <th className="py-2 pr-2 text-right font-medium">Deveria ter</th>
              <th className="py-2 pr-2 text-right font-medium">Contei</th>
              <th className="py-2 text-right font-medium">Vendeu</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.productId} className="border-b border-border last:border-0">
                <td className="py-2 pr-2 text-foreground">
                  {r.name}
                  <span className="block text-xs text-text-muted">
                    {formatBRL(r.unitPrice)} · comissão {formatCommissionRule(r.commission)}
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
                <td className="py-2 text-right font-medium text-foreground">{r.sold}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mb-4 rounded-lg bg-surface-hover p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-text-muted">Vendido ({soldUnits} un.)</span>
          <span className="text-foreground">{formatBRL(gross)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-text-muted">Comissão do revendedor</span>
          <span className="text-foreground">− {formatBRL(commission)}</span>
        </div>
        <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold">
          <span className="text-foreground">A receber</span>
          <span className="text-success">{formatBRL(net)}</span>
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

      <Button type="button" variant="brand" onClick={submit} disabled={isPending || hasInvalid}>
        {isPending ? "Registrando..." : "Registrar acerto"}
      </Button>
      <p className="mt-2 text-xs text-text-muted">
        Deixe em branco o que não mexeu. Para repor, registre o acerto e depois faça uma nova carga.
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
 * Editar o preço de um produto que já está no expositor: aumenta ou diminui o
 * valor cobrado do revendedor no próximo acerto. Pode guardar como o preço
 * combinado com ele, para as próximas cargas.
 */
export function EditItemPriceButton({
  displayId,
  productId,
  productName,
  unitPrice,
  resellerName,
}: {
  displayId: string;
  productId: string;
  productName: string;
  unitPrice: number;
  resellerName: string | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saveAsResellerPrice, setSaveAsResellerPrice] = useState(true);
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const text = value.trim();
  const parsed = Number(text.includes(",") ? text.replace(/./g, "").replace(",", ".") : text);
  const price = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;

  function open() {
    setValue(unitPrice.toFixed(2).replace(".", ","));
    setError(undefined);
    setEditing(true);
  }

  function save() {
    if (price === null) return;
    setError(undefined);
    startTransition(async () => {
      const result = await updateDisplayItemPriceAction(displayId, {
        productId,
        unitPrice: price,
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

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        <Input
          inputMode="decimal"
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setEditing(false);
          }}
          className={text && price === null ? "w-24 border-danger py-1 text-right" : "w-24 py-1 text-right"}
          aria-label={`Novo preço de ${productName}`}
        />
        <button
          type="button"
          onClick={save}
          disabled={isPending || price === null || price === unitPrice}
          className="text-sm font-medium text-brand hover:underline disabled:text-text-muted disabled:no-underline"
        >
          {isPending ? "..." : "Salvar"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="text-sm text-text-secondary hover:underline"
        >
          Cancelar
        </button>
      </div>
      {resellerName && (
        <label className="flex items-center gap-1 text-xs text-text-muted">
          <input
            type="checkbox"
            checked={saveAsResellerPrice}
            onChange={(e) => setSaveAsResellerPrice(e.target.checked)}
          />
          Guardar como preço de {resellerName} nas próximas cargas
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
