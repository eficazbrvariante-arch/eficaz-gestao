"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatBRL } from "@/lib/format";
import { clsx } from "@/lib/clsx";
import { Input } from "@/components/ui/input";
import { formatCommissionRule, type CommissionKind, type CommissionRule } from "@/modules/displays/commission";
import {
  setDefaultResellerCommissionAction,
  setDefaultResellerPriceAction,
  setResellerCommissionAction,
  setResellerPriceAction,
} from "./actions";

export type PriceRow = {
  id: string;
  name: string;
  /** Nulo quando o perfil não pode ver custo (ver `canViewProductCost`). */
  costPrice: number | null;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  resellerPrice: number | null;
  defaultCommission: CommissionRule | null;
  resellerCommission: CommissionRule | null;
};

function parsePrice(raw: string) {
  const text = raw.trim();
  // "1.234,56" / "19,90" no padrão brasileiro; "19.90" também aceito.
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function marginLabel(price: number, cost: number | null) {
  if (cost === null || cost <= 0 || price <= 0) return null;
  return Math.round(((price - cost) / price) * 1000) / 10;
}

/**
 * Tabela de preço de revenda editável linha a linha. Sem `resellerId`, edita
 * o preço PADRÃO de revendedor; com `resellerId`, o preço combinado com
 * aquele revendedor (que vence o padrão na carga do expositor).
 */
export function PriceTableEditor({
  rows,
  resellerId,
  resellerName,
  generalCommission,
}: {
  rows: PriceRow[];
  resellerId?: string;
  resellerName?: string;
  /** Comissão geral do revendedor (só na ficha dele) — vale quando o produto não tem a sua. */
  generalCommission?: CommissionRule;
}) {
  const [query, setQuery] = useState("");
  const [onlyPriced, setOnlyPriced] = useState(false);
  const showCost = rows.some((r) => r.costPrice !== null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q)) return false;
      if (onlyPriced) return resellerId ? r.resellerPrice !== null : r.defaultPrice !== null;
      return true;
    });
  }, [rows, query, onlyPriced, resellerId]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input
          placeholder="Buscar produto..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="max-w-xs"
        />
        <label className="flex items-center gap-2 text-sm text-text-secondary">
          <input type="checkbox" checked={onlyPriced} onChange={(e) => setOnlyPriced(e.target.checked)} />
          {resellerId ? `Só os que têm preço próprio para ${resellerName ?? "este revendedor"}` : "Só os que já têm preço padrão"}
        </label>
        <span className="text-xs text-text-muted">{filtered.length} produto(s)</span>
      </div>

      <div className="max-h-[70vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 border-b border-border bg-surface text-left text-text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Produto</th>
              {showCost && <th className="px-3 py-2 text-right font-medium">Custo</th>}
              <th className="px-3 py-2 text-right font-medium">Loja</th>
              <th className="px-3 py-2 text-right font-medium">{resellerId ? "Padrão revend." : "Preço padrão revendedor"}</th>
              {resellerId && <th className="px-3 py-2 text-right font-medium">Preço deste revendedor</th>}
              {showCost && <th className="px-3 py-2 text-right font-medium">Margem</th>}
              <th className="px-3 py-2" />
              <th className="px-3 py-2 font-medium">
                {resellerId ? "Comissão deste revendedor" : "Comissão padrão"}
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, 300).map((row) => (
              <PriceTableRow
                key={row.id}
                row={row}
                resellerId={resellerId}
                showCost={showCost}
                generalCommission={generalCommission}
              />
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-text-muted">
                  Nenhum produto encontrado.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {filtered.length > 300 && (
        <p className="mt-2 text-xs text-text-muted">Mostrando 300 de {filtered.length}. Use a busca para achar o produto.</p>
      )}
    </div>
  );
}

function PriceTableRow({
  row,
  resellerId,
  showCost,
  generalCommission,
}: {
  row: PriceRow;
  resellerId?: string;
  showCost: boolean;
  generalCommission?: CommissionRule;
}) {
  const router = useRouter();
  const current = resellerId ? row.resellerPrice : row.defaultPrice;
  const [value, setValue] = useState(current !== null ? current.toFixed(2).replace(".", ",") : "");
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  const typed = parsePrice(value);
  // O que vale de fato na carga, se salvar o que está digitado.
  const effective = typed ?? (resellerId ? row.defaultPrice ?? row.salePrice : row.salePrice);
  const margin = marginLabel(effective, row.costPrice);
  const dirty = value.trim() === "" ? current !== null : typed !== null && typed !== current;

  function save(price: number | null) {
    setMessage({});
    startTransition(async () => {
      const input = { productId: row.id, price };
      const result = resellerId
        ? await setResellerPriceAction(resellerId, input)
        : await setDefaultResellerPriceAction(input);
      setMessage(result);
      if (result.success) {
        if (price === null) setValue("");
        router.refresh();
      }
    });
  }

  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-3 py-2 text-foreground">
        {row.name}
        <span className="block text-xs text-text-muted">{row.stockQty} na loja</span>
      </td>
      {showCost && (
        <td className="px-3 py-2 text-right text-text-secondary">
          {row.costPrice !== null ? formatBRL(row.costPrice) : "—"}
        </td>
      )}
      <td className="px-3 py-2 text-right text-text-secondary">{formatBRL(row.salePrice)}</td>
      {resellerId ? (
        <td className="px-3 py-2 text-right text-text-secondary">
          {row.defaultPrice !== null ? formatBRL(row.defaultPrice) : "—"}
        </td>
      ) : null}
      <td className="px-3 py-2 text-right">
        <Input
          inputMode="decimal"
          value={value}
          placeholder={formatBRL(resellerId ? row.defaultPrice ?? row.salePrice : row.salePrice)}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && dirty) save(typed);
          }}
          className={clsx("ml-auto w-28 text-right", value && typed === null && "border-danger")}
          aria-label={`Preço de ${row.name}`}
        />
      </td>
      {showCost && (
        <td
          className={clsx(
            "px-3 py-2 text-right",
            margin === null ? "text-text-muted" : margin < 0 ? "text-danger" : "text-success"
          )}
        >
          {margin === null ? "—" : `${margin.toLocaleString("pt-BR")}%`}
        </td>
      )}
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <button
          type="button"
          disabled={!dirty || isPending || (value.trim() !== "" && typed === null)}
          onClick={() => save(value.trim() === "" ? null : typed)}
          className="text-sm font-medium text-brand hover:underline disabled:text-text-muted disabled:no-underline"
        >
          {isPending ? "..." : "Salvar"}
        </button>
        {current !== null && !isPending && (
          <button
            type="button"
            onClick={() => save(null)}
            className="ml-3 text-sm text-text-secondary hover:underline"
            title={resellerId ? "Volta a valer o preço padrão" : "Volta a valer o preço da loja"}
          >
            Limpar
          </button>
        )}
        {message.error && <span className="block text-xs text-danger">{message.error}</span>}
        {message.success && <span className="block text-xs text-success">Salvo</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <CommissionCell row={row} resellerId={resellerId} generalCommission={generalCommission} />
      </td>
    </tr>
  );
}

/**
 * Comissão do produto: % do valor vendido ou R$ fixo por unidade. Vazio =
 * vale a regra de cima (padrão do produto → geral do revendedor).
 */
function CommissionCell({
  row,
  resellerId,
  generalCommission,
}: {
  row: PriceRow;
  resellerId?: string;
  generalCommission?: CommissionRule;
}) {
  const router = useRouter();
  const current = resellerId ? row.resellerCommission : row.defaultCommission;
  const [type, setType] = useState<CommissionKind>(current?.type ?? "PERCENT");
  const [value, setValue] = useState(current ? current.value.toFixed(2).replace(".", ",") : "");
  const [message, setMessage] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  const typed = parsePrice(value);
  const invalid = value.trim() !== "" && (typed === null || (type === "PERCENT" && typed > 100));
  const dirty =
    value.trim() === ""
      ? current !== null
      : typed !== null && (current === null || typed !== current.value || type !== current.type);

  // O que vale hoje quando este campo fica vazio.
  const fallback = resellerId
    ? row.defaultCommission
      ? `padrão: ${formatCommissionRule(row.defaultCommission)}`
      : generalCommission
        ? `geral: ${formatCommissionRule(generalCommission)}`
        : null
    : "geral do revendedor";

  function save(rule: CommissionRule | null) {
    setMessage({});
    startTransition(async () => {
      const input = { productId: row.id, rule };
      const result = resellerId
        ? await setResellerCommissionAction(resellerId, input)
        : await setDefaultResellerCommissionAction(input);
      setMessage(result);
      if (result.success) {
        if (rule === null) setValue("");
        router.refresh();
      }
    });
  }

  return (
    <div className="flex items-center gap-2">
      <select
        value={type}
        onChange={(e) => setType(e.target.value as CommissionKind)}
        className="rounded-md border border-border bg-surface px-2 py-2 text-sm text-foreground"
        aria-label={`Tipo de comissão de ${row.name}`}
      >
        <option value="PERCENT">%</option>
        <option value="FIXED">R$/un.</option>
      </select>
      <Input
        inputMode="decimal"
        value={value}
        placeholder={fallback ?? "—"}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && dirty && !invalid && typed !== null) save({ type, value: typed });
        }}
        className={clsx("w-36 text-right", invalid && "border-danger")}
        aria-label={`Comissão de ${row.name}`}
      />
      <button
        type="button"
        disabled={!dirty || isPending || invalid}
        onClick={() => save(value.trim() === "" || typed === null ? null : { type, value: typed })}
        className="text-sm font-medium text-brand hover:underline disabled:text-text-muted disabled:no-underline"
      >
        {isPending ? "..." : "Salvar"}
      </button>
      {current !== null && !isPending && (
        <button
          type="button"
          onClick={() => save(null)}
          className="text-sm text-text-secondary hover:underline"
          title={resellerId ? "Volta a valer a comissão padrão do produto ou a geral do revendedor" : "Volta a valer a comissão geral de cada revendedor"}
        >
          Limpar
        </button>
      )}
      {message.error && <span className="text-xs text-danger">{message.error}</span>}
      {message.success && <span className="text-xs text-success">Salvo</span>}
    </div>
  );
}
