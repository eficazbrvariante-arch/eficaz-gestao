"use client";

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useRequestKey } from "@/lib/use-request-key";
import { formatBRL } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import {
  receiveSettlementAction,
  returnFromDisplayAction,
  setDisplayItemMinQuantityAction,
  setDisplayRetiredAction,
  settleDisplayAction,
  updateDisplayItemPriceAction,
} from "../actions";
import { PAYMENT_LABELS } from "../labels";
import { parseMoneyInput, round2, summarizeLines, unitGain } from "@/modules/displays/transfer";
import { MultiImageUploadField } from "@/components/ui/multi-image-upload-field";
import { LOSS_TYPES, OCCURRENCE_LABELS, type OccurrenceType } from "@/modules/displays/occurrences";

/** Tipos que a loja informa na conferência (o resto da falta vira venda não registrada). */
const EXPLAIN_TYPES: OccurrenceType[] = ["LOST", "THEFT", "DAMAGED", "RETURNED"];

type Explanation = {
  quantities: Partial<Record<OccurrenceType, string>>;
  charge: Partial<Record<OccurrenceType, boolean>>;
  reason: string;
  responsible: string;
  photos: string[];
};
const EMPTY_EXPLANATION: Explanation = { quantities: {}, charge: {}, reason: "", responsible: "", photos: [] };

type Feedback = { error?: string; success?: string };

const toText = (value: number) => value.toFixed(2).replace(".", ",");

function parseMoney(raw: string) {
  const value = parseMoneyInput(raw);
  return value !== null && value > 0 ? value : null;
}

export type DisplayItemRow = {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  /** Repasse que vale hoje (ver `transfer.ts`). */
  transferPrice: number;
};

export type PendingPdvSummary = { count: number; units: number; total: number; transfer: number; gain: number; card: number };

/**
 * Visita / acerto (conferência). Entra no acerto:
 *   - o que o revendedor vendeu no PDV do portal desde o último acerto (pelo repasse);
 *   - a falta na contagem, explicada por tipo: extravio, furto e dano (cobrar
 *     do revendedor pelo repasse ou a Eficaz BR absorver), devolução (volta ao
 *     estoque da loja) e, o que sobrar, venda não registrada (preço de venda).
 */
export function SettlementForm({
  displayId,
  items,
  pendingPdv,
  credit,
}: {
  displayId: string;
  items: DisplayItemRow[];
  pendingPdv: PendingPdvSummary;
  /** Saldo a favor dele, que abate deste acerto. */
  credit: number;
}) {
  const router = useRouter();
  const { key, renew } = useRequestKey();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [explain, setExplain] = useState<Record<string, Explanation>>({});
  const [feedback, setFeedback] = useState<Feedback>({});
  const [isPending, startTransition] = useTransition();

  const rows = items.map((item) => {
    const raw = counts[item.productId];
    const remaining = raw === undefined || raw === "" ? item.quantity : Number(raw);
    const missing = Number.isFinite(remaining) ? Math.max(0, item.quantity - remaining) : 0;
    const ex = explain[item.productId] ?? EMPTY_EXPLANATION;
    const explained = EXPLAIN_TYPES.map((type) => ({ type, quantity: Math.max(0, Math.floor(Number(ex.quantities[type] || 0))) }));
    const explainedUnits = explained.reduce((acc, e) => acc + e.quantity, 0);
    const unregisteredUnits = Math.max(0, missing - explainedUnits);
    const lossUnits = explained.filter((e) => LOSS_TYPES.includes(e.type)).reduce((acc, e) => acc + e.quantity, 0);
    const lossesCharged = round2(
      explained.filter((e) => LOSS_TYPES.includes(e.type) && ex.charge[e.type]).reduce((acc, e) => acc + e.quantity * item.transferPrice, 0)
    );
    return {
      ...item,
      raw,
      remaining,
      missing,
      ex,
      explained,
      unregisteredUnits,
      lossesCharged,
      overExplained: explainedUnits > missing,
      needsReason: lossUnits > 0 && ex.reason.trim().length < 3,
      invalid: !Number.isFinite(remaining) || remaining < 0 || remaining > item.quantity,
    };
  });
  // Mesma conta do servidor (`settleDisplay` / `occurrences.ts`).
  const unregistered = summarizeLines(
    rows.map((r) => ({ quantity: r.unregisteredUnits, unitPrice: r.unitPrice, transferPrice: r.unitPrice }))
  );
  const lossesCharged = round2(rows.reduce((acc, r) => acc + r.lossesCharged, 0));
  const gross = round2(pendingPdv.total + unregistered.total);
  const transfer = round2(pendingPdv.transfer + unregistered.total + lossesCharged);
  const gain = round2(pendingPdv.total - pendingPdv.transfer);
  const toReceive = round2(transfer - pendingPdv.card - credit);
  const hasInvalid = rows.some((r) => r.invalid || r.overExplained || r.needsReason);
  const missingUnits = rows.reduce((acc, r) => acc + r.missing, 0);
  const nothing = pendingPdv.count === 0 && missingUnits === 0;

  function updateExplain(productId: string, change: (current: Explanation) => Explanation) {
    setExplain((all) => ({ ...all, [productId]: change(all[productId] ?? EMPTY_EXPLANATION) }));
  }

  function submit() {
    const missing = missingUnits > 0 ? ` Faltaram ${missingUnits} un. na contagem.` : "";
    const question = `Registrar o acerto? ${pendingPdv.count} ${pendingPdv.count === 1 ? "venda" : "vendas"} do portal, ${formatBRL(gross)} vendido, parte da Eficaz BR ${formatBRL(transfer)}.${missing}`;
    if (!window.confirm(question)) return;
    setFeedback({});
    startTransition(async () => {
      const result = await settleDisplayAction(displayId, {
        counts: rows.map((r) => ({ productId: r.productId, remaining: r.remaining })),
        occurrences: rows
          .filter((r) => r.missing > 0)
          .flatMap((r) =>
            r.explained
              .filter((e) => e.quantity > 0)
              .map((e) => ({
                productId: r.productId,
                type: e.type,
                quantity: e.quantity,
                chargeReseller: LOSS_TYPES.includes(e.type) ? !!r.ex.charge[e.type] : false,
                reason: r.ex.reason,
                responsible: r.ex.responsible,
                photos: LOSS_TYPES.includes(e.type) ? r.ex.photos : [],
              }))
          ),
        notes,
      }, key);
      setFeedback(result);
      if (result.success) {
        renew();
        setCounts({});
        setExplain({});
        setNotes("");
        router.refresh();
      }
    });
  }

  if (items.length === 0 && pendingPdv.count === 0) {
    return <p className="text-sm text-text-secondary">O expositor está vazio — faça uma carga primeiro.</p>;
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />

      <div className="mb-4 rounded-lg border border-border p-3 text-sm">
        <p className="font-medium text-foreground">Vendas no PDV do portal desde o último acerto</p>
        {pendingPdv.count === 0 ? (
          <p className="text-text-secondary">Nenhuma.</p>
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
            <thead className="border-b border-border text-left text-text-secondary">
              <tr>
                <th className="py-2 pr-2 font-medium">Produto</th>
                <th className="py-2 pr-2 text-right font-medium">Sistema</th>
                <th className="py-2 pr-2 text-right font-medium">Contei</th>
                <th className="py-2 text-right font-medium">Faltou</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.productId}>
                <tr className={r.missing > 0 ? "" : "border-b border-border last:border-0"}>
                  <td className="py-2 pr-2 text-foreground">
                    {r.name}
                    <span className="block text-xs text-text-secondary">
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
                  <td className={r.missing > 0 ? "py-2 text-right font-medium text-warning" : "py-2 text-right text-text-secondary"}>
                    {r.missing}
                  </td>
                </tr>
                {r.missing > 0 && (
                  <tr className="border-b border-border">
                    <td colSpan={4} className="pb-3">
                      <OccurrenceEditor
                        row={r}
                        onChange={(change) => updateExplain(r.productId, change)}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-text-secondary">
            O sistema já desconta as vendas do PDV. Se faltar produto, explique a falta (extravio, furto, dano ou
            devolução). O que ficar sem explicação entra como venda não registrada, cobrada pelo preço de venda.
          </p>
        </div>
      )}

      <div className="mb-4 rounded-lg bg-surface-hover p-3 text-sm">
        <div className="flex justify-between">
          <span className="text-text-secondary">Vendido ({pendingPdv.units + unregistered.units} un.)</span>
          <span className="text-foreground">{formatBRL(gross)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-text-secondary">Ganho do revendedor (vendas do PDV)</span>
          <span className="text-foreground">− {formatBRL(gain)}</span>
        </div>
        {lossesCharged > 0 && (
          <div className="flex justify-between">
            <span className="text-text-secondary">Perdas cobradas do revendedor (repasse)</span>
            <span className="text-foreground">+ {formatBRL(lossesCharged)}</span>
          </div>
        )}
        {pendingPdv.card > 0 && (
          <div className="flex justify-between gap-3">
            <span className="text-text-secondary">Cartão que já caiu na máquina da Eficaz BR</span>
            <span className="shrink-0 text-foreground">− {formatBRL(pendingPdv.card)}</span>
          </div>
        )}
        {credit > 0 && (
          <div className="flex justify-between gap-3">
            <span className="text-text-secondary">Ele já entregou a mais</span>
            <span className="shrink-0 text-foreground">− {formatBRL(credit)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between border-t border-border pt-1 font-semibold">
          <span className="text-foreground">{toReceive < 0 ? "Sobra a favor do expositor" : "Total a receber"}</span>
          <span className="text-success">{formatBRL(Math.abs(toReceive))}</span>
        </div>
      </div>

      <div className="mb-3">
        <Label htmlFor="settle-notes">Observação</Label>
        <Input id="settle-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <Button type="button" variant="brand" onClick={submit} disabled={isPending || hasInvalid || nothing}>
        {isPending ? "Registrando..." : "Registrar acerto"}
      </Button>
      <p className="mt-2 text-xs text-text-secondary">
        {nothing
          ? "Nada para acertar: nenhuma venda no PDV e a contagem bate com o sistema."
          : "Deixe em branco o que bate com o sistema. O valor é recebido no topo da página. Para repor, registre o acerto e depois faça uma nova carga."}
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
  const { key, renew } = useRequestKey();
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
      const result = await returnFromDisplayAction(displayId, { productId, quantity }, key);
      if (result.error) window.alert(result.error);
      else renew();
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

/** Estoque mínimo do produto no expositor — base da reposição sugerida. */
export function MinQuantityButton({
  displayId,
  productId,
  productName,
  current,
}: {
  displayId: string;
  productId: string;
  productName: string;
  current: number;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function onClick() {
    const answer = window.prompt(
      `Estoque mínimo de ${productName} neste expositor (0 = sem mínimo; a sugestão usa só o giro):`,
      String(current)
    );
    if (answer === null) return;
    const value = Number(answer.trim());
    if (!Number.isInteger(value) || value < 0 || value > 9999) {
      window.alert("Informe um número inteiro de 0 a 9999.");
      return;
    }
    startTransition(async () => {
      const result = await setDisplayItemMinQuantityAction(displayId, productId, value);
      if (result.error) window.alert(result.error);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isPending}
      title="Estoque mínimo no expositor"
      className="whitespace-nowrap text-sm text-text-secondary hover:underline disabled:opacity-50"
    >
      {isPending ? "..." : `Mín. ${current}`}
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
        <label className="text-left text-xs text-text-secondary">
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
        <label className="text-left text-xs text-text-secondary">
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
          className="pb-1.5 text-sm font-medium text-brand hover:underline disabled:text-text-secondary disabled:no-underline"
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
        <label className="flex items-center gap-1 text-xs text-text-secondary">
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

/**
 * Recebe um acerto pendente — inteiro ou em parcelas. Vazio = o que falta.
 */
export function ReceiveSettlementForm({
  settlementId,
  outstanding,
}: {
  settlementId: string;
  /** Quanto falta receber (valor do acerto menos parcelas já pagas). */
  outstanding?: number;
}) {
  const router = useRouter();
  const { key, renew } = useRequestKey();
  const [method, setMethod] = useState("PIX");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    setError(undefined);
    const value = amount.trim() ? parseMoneyInput(amount) : undefined;
    if (value === null) {
      setError("Valor inválido.");
      return;
    }
    startTransition(async () => {
      const result = await receiveSettlementAction(settlementId, { paymentMethod: method, amount: value }, key);
      if (result.error) setError(result.error);
      else {
        renew();
        setAmount("");
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Input
        inputMode="decimal"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
        placeholder={outstanding !== undefined ? toText(outstanding) : "Valor"}
        aria-label="Valor recebido (vazio = tudo)"
        title="Vazio = recebe tudo o que falta. Digite um valor menor para receber em parcelas."
        className="w-24 py-1 text-right"
      />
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
      <p className="w-full text-right text-xs text-text-secondary">Entra no Caixa dos Expositores.</p>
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

type OccurrenceRow = {
  productId: string;
  name: string;
  missing: number;
  unitPrice: number;
  transferPrice: number;
  ex: Explanation;
  unregisteredUnits: number;
  overExplained: boolean;
  needsReason: boolean;
};

/** Explica a falta de um produto na conferência. */
function OccurrenceEditor({
  row,
  onChange,
}: {
  row: OccurrenceRow;
  onChange: (change: (current: Explanation) => Explanation) => void;
}) {
  const hasLoss = LOSS_TYPES.some((type) => Number(row.ex.quantities[type] || 0) > 0);
  return (
    <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-xs">
      <p className="mb-2 font-medium text-foreground">
        Faltaram {row.missing} un. de {row.name} — o que aconteceu?
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {EXPLAIN_TYPES.map((type) => {
          const isLossType = LOSS_TYPES.includes(type);
          const qty = Number(row.ex.quantities[type] || 0);
          return (
            <div key={type}>
              <Label htmlFor={`occ-${row.productId}-${type}`}>{OCCURRENCE_LABELS[type]}</Label>
              <Input
                id={`occ-${row.productId}-${type}`}
                type="number"
                min="0"
                max={row.missing}
                placeholder="0"
                value={row.ex.quantities[type] ?? ""}
                onChange={(e) =>
                  onChange((cur) => ({ ...cur, quantities: { ...cur.quantities, [type]: e.target.value } }))
                }
                className="w-full text-right"
              />
              {isLossType && qty > 0 && (
                <label className="mt-1 flex items-center gap-1 text-text-secondary">
                  <input
                    type="checkbox"
                    checked={!!row.ex.charge[type]}
                    onChange={(e) => onChange((cur) => ({ ...cur, charge: { ...cur.charge, [type]: e.target.checked } }))}
                  />
                  Cobrar do revendedor ({formatBRL(qty * row.transferPrice)})
                </label>
              )}
              {isLossType && qty > 0 && !row.ex.charge[type] && (
                <p className="mt-0.5 text-text-secondary">Eficaz BR absorve</p>
              )}
              {type === "RETURNED" && qty > 0 && <p className="mt-0.5 text-text-secondary">Volta ao estoque da loja</p>}
            </div>
          );
        })}
      </div>
      <p className={row.overExplained ? "mt-2 font-medium text-danger" : "mt-2 text-text-secondary"}>
        {row.overExplained
          ? "As quantidades passam do que faltou."
          : row.unregisteredUnits > 0
            ? `${row.unregisteredUnits} un. como venda não registrada — cobrada pelo preço de venda (${formatBRL(row.unregisteredUnits * row.unitPrice)}).`
            : "Toda a falta explicada."}
      </p>
      {hasLoss && (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <Label htmlFor={`occ-reason-${row.productId}`}>Justificativa (obrigatória)</Label>
            <Input
              id={`occ-reason-${row.productId}`}
              value={row.ex.reason}
              onChange={(e) => onChange((cur) => ({ ...cur, reason: e.target.value }))}
              className={row.needsReason ? "border-danger" : ""}
              maxLength={300}
            />
          </div>
          <div>
            <Label htmlFor={`occ-resp-${row.productId}`}>Responsável</Label>
            <Input
              id={`occ-resp-${row.productId}`}
              value={row.ex.responsible}
              onChange={(e) => onChange((cur) => ({ ...cur, responsible: e.target.value }))}
              maxLength={80}
            />
          </div>
          <div className="sm:col-span-2">
            <Label>Fotos (até 5)</Label>
            <MultiImageUploadField
              value={row.ex.photos}
              onChange={(photos) => onChange((cur) => ({ ...cur, photos }))}
              max={5}
              alt="Foto da ocorrência"
              uploadUrl="/api/expositores/upload"
            />
          </div>
        </div>
      )}
    </div>
  );
}
