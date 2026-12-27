"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { Input } from "@/components/ui/input";
import { gainMargin, parseMoneyInput, unitGain } from "@/modules/displays/transfer";
import { setDefaultResellerPriceAction, setResellerPriceAction } from "./actions";
import { useEditPanel } from "./edit-panel";

export type PriceRow = {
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

const toText = (value: number | null) => (value !== null ? value.toFixed(2).replace(".", ",") : "");

/**
 * Tabela de revenda editável linha a linha: preço de venda ao consumidor e
 * repasse à loja. Sem `resellerId`, edita o PADRÃO; com `resellerId`, os
 * valores combinados com aquele revendedor (vencem o padrão na carga).
 */
export function PriceTableEditor({
  rows,
  resellerId,
  resellerName,
}: {
  rows: PriceRow[];
  resellerId?: string;
  resellerName?: string;
}) {
  const [query, setQuery] = useState("");
  const [onlyPriced, setOnlyPriced] = useState(false);
  const showCost = rows.some((r) => r.costPrice !== null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q)) return false;
      if (onlyPriced) {
        return resellerId
          ? r.resellerPrice !== null || r.resellerTransfer !== null
          : r.defaultPrice !== null || r.defaultTransfer !== null;
      }
      return true;
    });
  }, [rows, query, onlyPriced, resellerId]);

  return (
    <div>
      <div data-panel-ignore className="mb-3 flex flex-wrap items-center gap-3">
        <Input
          placeholder="Buscar produto..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="max-w-xs"
        />
        <label className="flex items-center gap-2 text-sm text-text-secondary">
          <input type="checkbox" checked={onlyPriced} onChange={(e) => setOnlyPriced(e.target.checked)} />
          {resellerId
            ? `Só os que têm valor próprio para ${resellerName ?? "este revendedor"}`
            : "Só os que já têm valor padrão"}
        </label>
        <span className="text-xs text-text-secondary">{filtered.length} produto(s)</span>
      </div>

      <div className="max-h-[65vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 border-b border-border bg-surface text-left text-text-secondary">
            <tr>
              <th className="px-3 py-2 font-medium">Produto</th>
              {showCost && <th className="px-3 py-2 text-right font-medium">Custo</th>}
              <th className="px-3 py-2 text-right font-medium">Loja</th>
              {resellerId && <th className="px-3 py-2 text-right font-medium">Padrão (venda / repasse)</th>}
              <th className="px-3 py-2 text-right font-medium">Preço de venda</th>
              <th className="px-3 py-2 text-right font-medium">Repasse à loja</th>
              <th className="px-3 py-2 text-right font-medium">Ganho do revendedor</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, 300).map((row) => (
              <PriceTableRow key={row.id} row={row} resellerId={resellerId} showCost={showCost} />
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-text-secondary">
                  Nenhum produto encontrado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {filtered.length > 300 && (
        <p className="mt-2 text-xs text-text-secondary">Mostrando 300 de {filtered.length}. Use a busca para achar o produto.</p>
      )}
    </div>
  );
}

function PriceTableRow({ row, resellerId, showCost }: { row: PriceRow; resellerId?: string; showCost: boolean }) {
  const router = useRouter();
  const panelSaved = useEditPanel();
  const currentPrice = resellerId ? row.resellerPrice : row.defaultPrice;
  const currentTransfer = resellerId ? row.resellerTransfer : row.defaultTransfer;
  const [price, setPrice] = useState(toText(currentPrice));
  const [transfer, setTransfer] = useState(toText(currentTransfer));
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  const typedPrice = parseMoneyInput(price);
  const typedTransfer = parseMoneyInput(transfer);
  const priceInvalid = price.trim() !== "" && (typedPrice === null || typedPrice <= 0);
  const transferInvalid = transfer.trim() !== "" && typedTransfer === null;

  // O que vale de fato se salvar o que está digitado (em branco = o de cima).
  const fallbackPrice = resellerId ? (row.defaultPrice ?? row.salePrice) : row.salePrice;
  const fallbackTransfer = resellerId ? row.defaultTransfer : null;
  const effectivePrice = typedPrice ?? fallbackPrice;
  const effectiveTransfer = typedTransfer ?? fallbackTransfer;
  const overPrice = effectiveTransfer !== null && effectiveTransfer > effectivePrice;

  const nextPrice = price.trim() === "" ? null : typedPrice;
  const nextTransfer = transfer.trim() === "" ? null : typedTransfer;
  const dirty = nextPrice !== currentPrice || nextTransfer !== currentTransfer;
  const hasAny = currentPrice !== null || currentTransfer !== null;

  function save(fields: { price: number | null; transferPrice: number | null }) {
    setMessage({});
    startTransition(async () => {
      const input = { productId: row.id, ...fields };
      const result = resellerId
        ? await setResellerPriceAction(resellerId, input)
        : await setDefaultResellerPriceAction(input);
      setMessage(result);
      if (result.success) {
        setPrice(toText(fields.price));
        setTransfer(toText(fields.transferPrice));
        panelSaved?.({ keepOpen: true });
        router.refresh();
      }
    });
  }

  const canSave = dirty && !isPending && !priceInvalid && !transferInvalid && !overPrice;
  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && canSave) save({ price: nextPrice, transferPrice: nextTransfer });
  };

  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-2 text-foreground">
        {row.name}
        <span className="block text-xs text-text-secondary">{row.stockQty} na loja</span>
      </td>
      {showCost && (
        <td className="px-3 py-2 text-right text-text-secondary">
          {row.costPrice !== null ? formatBRL(row.costPrice) : "—"}
        </td>
      )}
      <td className="px-3 py-2 text-right text-text-secondary">{formatBRL(row.salePrice)}</td>
      {resellerId && (
        <td className="px-3 py-2 text-right text-text-secondary">
          {row.defaultPrice !== null ? formatBRL(row.defaultPrice) : "—"} /{" "}
          {row.defaultTransfer !== null ? formatBRL(row.defaultTransfer) : "—"}
        </td>
      )}
      <td className="px-3 py-2 text-right">
        <Input
          inputMode="decimal"
          value={price}
          placeholder={formatBRL(fallbackPrice)}
          onChange={(e) => setPrice(e.target.value)}
          onKeyDown={onEnter}
          className={clsx("ml-auto w-28 text-right", priceInvalid && "border-danger")}
          aria-label={`Preço de venda de ${row.name}`}
        />
      </td>
      <td className="px-3 py-2 text-right">
        <Input
          inputMode="decimal"
          value={transfer}
          placeholder={fallbackTransfer !== null ? formatBRL(fallbackTransfer) : "—"}
          onChange={(e) => setTransfer(e.target.value)}
          onKeyDown={onEnter}
          className={clsx("ml-auto w-28 text-right", (transferInvalid || overPrice) && "border-danger")}
          aria-label={`Repasse de ${row.name}`}
        />
      </td>
      <td className="px-3 py-2 text-right">
        {effectiveTransfer === null ? (
          <span className="text-xs text-text-secondary">defina o repasse</span>
        ) : overPrice ? (
          <span className="text-xs text-danger">repasse maior que a venda</span>
        ) : (
          <span className="font-medium text-success">
            {formatBRL(unitGain(effectivePrice, effectiveTransfer))}
            <span className="block text-xs font-normal">
              {gainMargin(effectivePrice, effectiveTransfer).toLocaleString("pt-BR")}%
            </span>
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <button
          type="button"
          disabled={!canSave}
          onClick={() => save({ price: nextPrice, transferPrice: nextTransfer })}
          className="text-sm font-medium text-brand hover:underline disabled:text-text-secondary disabled:no-underline"
        >
          {isPending ? "..." : "Salvar"}
        </button>
        {hasAny && !isPending && (
          <button
            type="button"
            onClick={() => save({ price: null, transferPrice: null })}
            className="ml-3 text-sm text-text-secondary hover:underline"
            title={resellerId ? "Volta a valer o padrão" : "Volta a valer o preço da loja"}
          >
            Limpar
          </button>
        )}
        {message.error && <span className="block text-xs text-danger">{message.error}</span>}
        {message.success && <span className="block text-xs text-success">Salvo</span>}
      </td>
    </tr>
  );
}
