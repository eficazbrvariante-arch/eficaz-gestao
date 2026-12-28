"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { formatBRL } from "@/lib/format";
import {
  cancelSaleSchema,
  type CancelSaleInput,
  type CancelSaleFormValues,
} from "@/lib/validations/sale";
import {
  cancelSaleAction,
  editSaleAction,
  editSalePaymentMethodAction,
  reportSaleItemDefectAction,
} from "../actions";
import { searchCustomersAction } from "../../clientes/actions";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FieldError } from "@/components/ui/field-error";
import { FormBanner } from "@/components/ui/form-banner";
import { MultiImageUploadField } from "@/components/ui/multi-image-upload-field";

type CustomerOption = { id: string; name: string; document: string | null; phone: string | null };

export type SaleItemDefectOption = {
  id: string;
  nameSnapshot: string;
  /** Quantidade ainda trocável — quantidade do item menos o que já foi reportado antes. */
  remaining: number;
};

export type EditableSaleItem = {
  id: string;
  nameSnapshot: string;
  quantity: number;
  unitPrice: number;
  discount: number;
};

export type EditableSalePayment = {
  id: string;
  method: string;
  amount: number;
};

/** Só essas trocam entre si numa correção — as demais têm efeito real no
 *  cadastro do cliente (crédito de loja, fiado, Crédito Eficaz) e exigem
 *  cancelamento/estorno, não correção. */
const EDITABLE_PAYMENT_METHODS = ["CASH", "PIX", "DEBIT", "CREDIT"] as const;

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: "Dinheiro",
  PIX: "PIX",
  DEBIT: "Cartão de Débito",
  CREDIT: "Cartão de Crédito",
  STORE_CREDIT: "Crédito de loja",
  FIADO: "Fiado",
  CREDITO_EFICAZ: "Crédito Eficaz",
};

/** Tolerância pra comparar o total corrigido com o original (ruído de ponto flutuante). */
const CENT = 0.005;

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
    >
      Imprimir comprovante
    </button>
  );
}

export function SaleActions({
  saleId,
  saleTotal,
  totalAdjustment = 0,
  creditoEficazPaid = 0,
  existingCustomer,
  canCancel,
  canEdit,
  canRevise,
  canViewAllSales,
  isAdmin,
  isCancelled,
  openCancelForm = false,
  items,
  editableItems,
  editablePayments,
}: {
  saleId: string;
  saleTotal: number;
  /** O que o total da venda tem além dos itens (acréscimo do Crédito Eficaz
   *  menos o benefício de convênio) — mesma conta de `editSaleItems`. */
  totalAdjustment?: number;
  /** Parte paga no Crédito Eficaz — no cancelamento volta pro limite, não vira crédito de loja. */
  creditoEficazPaid?: number;
  /** Cliente já vinculado à venda, se houver — recebe o crédito automaticamente. */
  existingCustomer: { id: string; name: string } | null;
  canCancel: boolean;
  /** Só ADMIN, venda não cancelada e caixa ainda aberto — ver `canEditSale`. */
  canEdit: boolean;
  /** Trocar produto ou pagamento, na tela `/editar` — ver `canReviseSale`. */
  canRevise: boolean;
  canViewAllSales: boolean;
  /** Só ADMIN pode cancelar sem gerar crédito de loja (`skipCredit`). */
  isAdmin: boolean;
  isCancelled: boolean;
  /** Abre o formulário de cancelamento já expandido (link direto da lista de vendas). */
  openCancelForm?: boolean;
  /** Itens da venda elegíveis para troca por defeito — só quem ainda tem quantidade sobrando aparece. */
  items: SaleItemDefectOption[];
  /** Itens da venda pra corrigir preço/desconto — sem produto/quantidade, isso não muda. */
  editableItems: EditableSaleItem[];
  /** Pagamentos da venda pra corrigir a forma — o valor de cada um não muda. */
  editablePayments: EditableSalePayment[];
}) {
  const [showCancel, setShowCancel] = useState(openCancelForm && canCancel && !isCancelled);
  const [serverError, setServerError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const [showEdit, setShowEdit] = useState(false);
  const [editValues, setEditValues] = useState<{ unitPrice: string; discount: string }[]>(() =>
    editableItems.map((item) => ({ unitPrice: String(item.unitPrice), discount: String(item.discount) }))
  );
  const [editError, setEditError] = useState<string>();
  const [isEditing, startEditTransition] = useTransition();

  const editedTotal = round2(
    editableItems.reduce((sum, item, index) => {
      const unitPrice = Number(editValues[index]?.unitPrice) || 0;
      const discount = Number(editValues[index]?.discount) || 0;
      return sum + round2(unitPrice * item.quantity - discount);
    }, totalAdjustment)
  );
  const storeCreditRefund = round2(Math.max(0, saleTotal - creditoEficazPaid));
  const totalDifference = round2(editedTotal - saleTotal);
  const totalChanged = Math.abs(totalDifference) > CENT;

  // Mudar o total exige ajustar os pagamentos junto (ver `editSaleItems`) —
  // só Dinheiro/PIX/Cartão mudam de valor; com qualquer outra forma na venda,
  // o total fica travado.
  const hasLockedPayment = editablePayments.some(
    (p) => !(EDITABLE_PAYMENT_METHODS as readonly string[]).includes(p.method)
  );
  const [paymentAmountValues, setPaymentAmountValues] = useState<Record<string, string>>({});
  const [paymentAmountsTouched, setPaymentAmountsTouched] = useState(false);
  // Sugestão automática: a diferença sai (ou entra) no primeiro pagamento que
  // comporta; se nenhum sozinho comporta a redução, vai baixando um por um.
  const suggestedPaymentAmounts = (() => {
    const amounts: Record<string, number> = Object.fromEntries(
      editablePayments.map((p) => [p.id, p.amount])
    );
    if (!totalChanged || editablePayments.length === 0) return amounts;
    const absorber = editablePayments.find((p) => p.amount + totalDifference >= -CENT);
    if (absorber) {
      amounts[absorber.id] = round2(absorber.amount + totalDifference);
      return amounts;
    }
    let remaining = -totalDifference;
    for (const p of editablePayments) {
      const cut = Math.min(p.amount, remaining);
      amounts[p.id] = round2(p.amount - cut);
      remaining = round2(remaining - cut);
    }
    return amounts;
  })();
  const effectivePaymentAmounts: Record<string, number> = paymentAmountsTouched
    ? Object.fromEntries(
        editablePayments.map((p) => [p.id, Number(paymentAmountValues[p.id]) || 0])
      )
    : suggestedPaymentAmounts;
  const paymentsSum = round2(
    editablePayments.reduce((sum, p) => sum + (effectivePaymentAmounts[p.id] ?? 0), 0)
  );
  const paymentsMatch = Math.abs(paymentsSum - editedTotal) <= CENT;
  const canSubmitEdit =
    !totalChanged || (!hasLockedPayment && editedTotal >= 0 && paymentsMatch);

  function changePaymentAmount(paymentId: string, value: string) {
    setPaymentAmountValues((prev) => ({
      ...(paymentAmountsTouched
        ? prev
        : Object.fromEntries(
            Object.entries(suggestedPaymentAmounts).map(([id, amount]) => [id, String(amount)])
          )),
      [paymentId]: value,
    }));
    setPaymentAmountsTouched(true);
  }

  function openEdit() {
    setEditValues(
      editableItems.map((item) => ({ unitPrice: String(item.unitPrice), discount: String(item.discount) }))
    );
    setEditError(undefined);
    setPaymentAmountValues({});
    setPaymentAmountsTouched(false);
    setPaymentMethodValues(Object.fromEntries(editablePayments.map((p) => [p.id, p.method])));
    setPaymentMethodError(undefined);
    setShowEdit(true);
  }

  function submitEdit() {
    setEditError(undefined);
    if (!canSubmitEdit) {
      setEditError(
        hasLockedPayment
          ? "Esta venda tem pagamento que não pode mudar de valor — o total precisa continuar igual."
          : "Os pagamentos precisam somar o novo total da venda."
      );
      return;
    }
    startEditTransition(async () => {
      const result = await editSaleAction(saleId, {
        edits: editableItems.map((item, index) => ({
          itemId: item.id,
          unitPrice: Number(editValues[index]?.unitPrice) || 0,
          discount: Number(editValues[index]?.discount) || 0,
        })),
        paymentAmounts: totalChanged
          ? editablePayments.map((p) => ({ paymentId: p.id, amount: effectivePaymentAmounts[p.id] ?? 0 }))
          : [],
      });
      if (result?.error) {
        setEditError(result.error);
        return;
      }
      setShowEdit(false);
    });
  }

  const [paymentMethodValues, setPaymentMethodValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(editablePayments.map((p) => [p.id, p.method]))
  );
  const [paymentMethodError, setPaymentMethodError] = useState<string>();
  const [isEditingPaymentMethod, startEditPaymentMethodTransition] = useTransition();

  function submitPaymentMethodEdit() {
    setPaymentMethodError(undefined);
    const edits = editablePayments
      .filter((p) => paymentMethodValues[p.id] && paymentMethodValues[p.id] !== p.method)
      .map((p) => ({ paymentId: p.id, method: paymentMethodValues[p.id] as "CASH" | "PIX" | "DEBIT" | "CREDIT" }));
    if (edits.length === 0) {
      setPaymentMethodError("Nenhuma alteração informada.");
      return;
    }
    startEditPaymentMethodTransition(async () => {
      const result = await editSalePaymentMethodAction(saleId, { edits });
      if (result?.error) {
        setPaymentMethodError(result.error);
        return;
      }
      setShowEdit(false);
    });
  }

  const [creditCustomer, setCreditCustomer] = useState<CustomerOption | null>(null);
  const [skipCredit, setSkipCredit] = useState(false);
  const [customerTerm, setCustomerTerm] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerOption[]>([]);
  const [isSearchingCustomer, startCustomerSearch] = useTransition();

  const reportableItems = items.filter((item) => item.remaining > 0);
  const [showDefect, setShowDefect] = useState(false);
  const [defectItemId, setDefectItemId] = useState(reportableItems[0]?.id ?? "");
  const [defectQuantity, setDefectQuantity] = useState(1);
  const [defectReason, setDefectReason] = useState("");
  const [defectPhotoUrls, setDefectPhotoUrls] = useState<string[]>([]);
  const [defectCustomer, setDefectCustomer] = useState<CustomerOption | null>(null);
  const [defectCustomerTerm, setDefectCustomerTerm] = useState("");
  const [defectCustomerResults, setDefectCustomerResults] = useState<CustomerOption[]>([]);
  const [isSearchingDefectCustomer, startDefectCustomerSearch] = useTransition();
  const [defectError, setDefectError] = useState<string>();
  const [isReportingDefect, startDefectTransition] = useTransition();

  const selectedDefectItem = reportableItems.find((item) => item.id === defectItemId);

  function searchDefectCustomers() {
    const query = defectCustomerTerm.trim();
    if (query.length < 2) return;
    startDefectCustomerSearch(async () => {
      setDefectCustomerResults(await searchCustomersAction(query));
    });
  }

  function submitDefect() {
    setDefectError(undefined);
    if (!selectedDefectItem) {
      setDefectError("Selecione o item com defeito.");
      return;
    }
    if (!existingCustomer && !defectCustomer) {
      setDefectError("Selecione o cliente que vai receber o crédito da troca.");
      return;
    }
    if (defectPhotoUrls.length === 0) {
      setDefectError("Adicione ao menos uma foto do produto com defeito.");
      return;
    }
    if (!defectReason.trim()) {
      setDefectError("Descreva o motivo do defeito.");
      return;
    }

    startDefectTransition(async () => {
      const result = await reportSaleItemDefectAction(saleId, {
        saleItemId: selectedDefectItem.id,
        quantity: defectQuantity,
        reason: defectReason,
        photoUrls: defectPhotoUrls,
        customerId: defectCustomer?.id ?? "",
      });
      if (result?.error) {
        setDefectError(result.error);
        return;
      }
      setShowDefect(false);
      setDefectQuantity(1);
      setDefectReason("");
      setDefectPhotoUrls([]);
      setDefectCustomer(null);
    });
  }

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CancelSaleFormValues, unknown, CancelSaleInput>({
    resolver: zodResolver(cancelSaleSchema),
  });

  function searchCustomers() {
    const query = customerTerm.trim();
    if (query.length < 2) return;
    startCustomerSearch(async () => {
      setCustomerResults(await searchCustomersAction(query));
    });
  }

  const onSubmit = (data: CancelSaleInput) => {
    if (!skipCredit && !existingCustomer && !creditCustomer) {
      setServerError("Selecione o cliente que vai receber o crédito do cancelamento.");
      return;
    }
    setServerError(undefined);
    startTransition(async () => {
      const result = await cancelSaleAction(saleId, {
        ...data,
        customerId: creditCustomer?.id ?? "",
        skipCredit,
      });
      if (result?.error) setServerError(result.error);
      else setShowCancel(false);
    });
  };

  return (
    <div className="print:hidden">
      <div className="flex flex-wrap gap-2">
        <PrintButton />
        <Link
          href="/pdv"
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Nova venda
        </Link>
        {canViewAllSales ? (
          <Link
            href="/vendas"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Ver todas as vendas
          </Link>
        ) : (
          <Link
            href="/vendas/buscar"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Buscar outra venda
          </Link>
        )}
        {canRevise && (
          <Link
            href={`/vendas/${saleId}/editar`}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50"
          >
            Editar produto ou pagamento
          </Link>
        )}
        {canEdit && (
          <button
            type="button"
            onClick={() => (showEdit ? setShowEdit(false) : openEdit())}
            className="rounded-md border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-50"
          >
            Corrigir preço ou desconto
          </button>
        )}
        {canCancel && !isCancelled && (
          <button
            type="button"
            onClick={() => setShowCancel((v) => !v)}
            className="rounded-md border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50"
          >
            Cancelar venda
          </button>
        )}
        {canCancel && !isCancelled && reportableItems.length > 0 && (
          <button
            type="button"
            onClick={() => setShowDefect((v) => !v)}
            className="rounded-md border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-700 hover:bg-amber-50"
          >
            Produto com defeito
          </button>
        )}
      </div>

      {showEdit && (
        <div className="mt-4 max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="mb-3 text-sm text-amber-900">
            Corrija preço unitário e/ou desconto dos itens já vendidos — o produto e a quantidade
            não mudam. Se o total mudar (ex.: desconto esquecido), o pagamento é ajustado junto. A
            correção fica registrada no histórico com seu nome.
          </p>
          <FormBanner message={editError} variant="error" />

          <div className="mb-3 space-y-3">
            {editableItems.map((item, index) => (
              <div key={item.id} className="rounded-md border border-amber-200 bg-white p-3">
                <p className="mb-2 text-sm font-medium text-slate-900">
                  {item.nameSnapshot} <span className="text-xs text-slate-400">× {item.quantity}</span>
                </p>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <Label htmlFor={`edit-price-${item.id}`}>Preço unitário</Label>
                    <Input
                      id={`edit-price-${item.id}`}
                      type="number"
                      step="0.01"
                      min={0}
                      value={editValues[index]?.unitPrice ?? ""}
                      onChange={(e) =>
                        setEditValues((prev) =>
                          prev.map((v, i) => (i === index ? { ...v, unitPrice: e.target.value } : v))
                        )
                      }
                    />
                  </div>
                  <div className="flex-1">
                    <Label htmlFor={`edit-discount-${item.id}`}>Desconto</Label>
                    <Input
                      id={`edit-discount-${item.id}`}
                      type="number"
                      step="0.01"
                      min={0}
                      value={editValues[index]?.discount ?? ""}
                      onChange={(e) =>
                        setEditValues((prev) =>
                          prev.map((v, i) => (i === index ? { ...v, discount: e.target.value } : v))
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="mb-3 flex justify-between rounded-md bg-white px-3 py-2 text-sm font-medium text-slate-900">
            <span>Total corrigido</span>
            <span>
              {formatBRL(editedTotal)}{" "}
              {totalChanged && (
                <span className="text-slate-500">(original: {formatBRL(saleTotal)})</span>
              )}
            </span>
          </div>

          {totalChanged && hasLockedPayment && (
            <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              Esta venda tem pagamento em Crédito de loja, Fiado ou Crédito Eficaz — o total não pode
              mudar por aqui, só ser redistribuído entre os itens. Para mudar o valor, cancele a venda.
            </p>
          )}

          {totalChanged && !hasLockedPayment && (
            <div className="mb-3 rounded-md border border-amber-200 bg-white p-3">
              <p className="mb-2 text-sm font-medium text-slate-900">
                {totalDifference < 0
                  ? `Devolver ${formatBRL(-totalDifference)} ao cliente`
                  : `Cobrar ${formatBRL(totalDifference)} a mais do cliente`}
              </p>
              <p className="mb-3 text-xs text-slate-600">
                {totalDifference < 0
                  ? "A devolução (dinheiro ou estorno no cartão/PIX) é feita fora do sistema. Confira de qual pagamento sai a diferença — o caixa passa a esperar esses valores."
                  : "Receba a diferença do cliente e confira em qual pagamento ela entra — o caixa passa a esperar esses valores."}
              </p>
              <div className="space-y-2">
                {editablePayments.map((payment) => (
                  <div key={payment.id} className="flex items-center justify-between gap-3">
                    <label htmlFor={`edit-payment-${payment.id}`} className="text-sm font-medium text-slate-900">
                      {PAYMENT_METHOD_LABELS[payment.method]}{" "}
                      <span className="text-xs text-slate-400">(era {formatBRL(payment.amount)})</span>
                    </label>
                    <Input
                      id={`edit-payment-${payment.id}`}
                      type="number"
                      step="0.01"
                      min={0}
                      className="w-32"
                      value={
                        paymentAmountsTouched
                          ? (paymentAmountValues[payment.id] ?? "")
                          : String(suggestedPaymentAmounts[payment.id] ?? 0)
                      }
                      onChange={(e) => changePaymentAmount(payment.id, e.target.value)}
                    />
                  </div>
                ))}
              </div>
              <p
                className={
                  paymentsMatch
                    ? "mt-2 text-xs font-medium text-emerald-700"
                    : "mt-2 text-xs font-medium text-red-700"
                }
              >
                Pagamentos somam {formatBRL(paymentsSum)}
                {paymentsMatch ? " — batem com o novo total." : ` — precisam somar ${formatBRL(editedTotal)}.`}
              </p>
            </div>
          )}

          <Button
            type="button"
            disabled={isEditing || !canSubmitEdit}
            fullWidth={false}
            onClick={submitEdit}
            className="bg-amber-600 px-4 hover:bg-amber-700"
          >
            {isEditing ? "Salvando..." : "Salvar correção"}
          </Button>

          {editablePayments.length > 0 && (
            <div className="mt-4 border-t border-amber-200 pt-4">
              <p className="mb-3 text-sm text-amber-900">
                Corrija a forma de pagamento — o valor de cada pagamento não muda, só como ele é
                classificado.
              </p>
              <FormBanner message={paymentMethodError} variant="error" />

              <div className="mb-3 space-y-2">
                {editablePayments.map((payment) => {
                  const editable = (EDITABLE_PAYMENT_METHODS as readonly string[]).includes(payment.method);
                  return (
                    <div
                      key={payment.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-white p-3"
                    >
                      <span className="text-sm font-medium text-slate-900">
                        {formatBRL(payment.amount)}
                      </span>
                      {editable ? (
                        <Select
                          value={paymentMethodValues[payment.id] ?? payment.method}
                          onChange={(e) =>
                            setPaymentMethodValues((prev) => ({ ...prev, [payment.id]: e.target.value }))
                          }
                          className="h-9 w-48"
                        >
                          {EDITABLE_PAYMENT_METHODS.map((method) => (
                            <option key={method} value={method}>
                              {PAYMENT_METHOD_LABELS[method]}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="text-xs text-slate-500">
                          {PAYMENT_METHOD_LABELS[payment.method]} — não pode ser corrigido por aqui
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <Button
                type="button"
                disabled={isEditingPaymentMethod}
                fullWidth={false}
                onClick={submitPaymentMethodEdit}
                className="bg-amber-600 px-4 hover:bg-amber-700"
              >
                {isEditingPaymentMethod ? "Salvando..." : "Salvar forma de pagamento"}
              </Button>
            </div>
          )}
        </div>
      )}

      {showCancel && (
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="mt-4 max-w-md rounded-xl border border-red-200 bg-red-50 p-4"
        >
          <p className="mb-3 text-sm text-red-900">
            O cancelamento devolve os itens ao estoque, mantém a venda no histórico como cancelada
            {skipCredit
              ? ""
              : storeCreditRefund > 0
                ? ` e gera ${formatBRL(storeCreditRefund)} de crédito de loja para o cliente`
                : ""}
            {creditoEficazPaid > 0
              ? `. Os ${formatBRL(creditoEficazPaid)} pagos no Crédito Eficaz voltam para o limite do cliente (não viram crédito de loja)`
              : ""}
            . Esta ação não pode ser desfeita.
          </p>
          <FormBanner message={serverError} variant="error" />

          {isAdmin && (
            <label className="mb-3 flex items-start gap-2 rounded-md border border-red-200 bg-white px-3 py-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={skipCredit}
                onChange={(e) => setSkipCredit(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium text-slate-900">Cancelar sem gerar crédito</span> — uso
                administrativo, quando a venda não deveria ter existido (erro de lançamento,
                duplicidade). Não vincula nem gera crédito para nenhum cliente.
              </span>
            </label>
          )}

          {!skipCredit && (
          <div className="mb-3">
            <Label>Cliente que recebe o crédito</Label>
            {existingCustomer ? (
              <div className="rounded-md bg-white px-3 py-2 text-sm text-slate-700">
                <span className="font-medium text-slate-900">{existingCustomer.name}</span>
                <span className="ml-1 text-xs text-slate-400">(já vinculado à venda)</span>
              </div>
            ) : creditCustomer ? (
              <div className="flex items-center justify-between rounded-md bg-white px-3 py-2">
                <p className="text-sm font-medium text-slate-900">{creditCustomer.name}</p>
                <button
                  type="button"
                  onClick={() => setCreditCustomer(null)}
                  className="text-xs text-red-600 hover:underline"
                >
                  Remover
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <Input
                    autoComplete="off"
                    value={customerTerm}
                    onChange={(e) => setCustomerTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        searchCustomers();
                      }
                    }}
                    placeholder="Nome, CPF/CNPJ ou telefone"
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={searchCustomers}
                    fullWidth={false}
                    className="shrink-0 px-3"
                  >
                    {isSearchingCustomer ? "Buscando..." : "Buscar"}
                  </Button>
                </div>
                {customerResults.length > 0 && (
                  <div className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                    {customerResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCreditCustomer(c);
                          setCustomerResults([]);
                          setCustomerTerm("");
                        }}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                      >
                        <span className="font-medium text-slate-900">{c.name}</span>
                        <span className="ml-2 text-xs text-slate-400">
                          {c.document ?? c.phone ?? ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  Cliente não cadastrado?{" "}
                  <Link href="/clientes/novo" target="_blank" className="underline">
                    Cadastre aqui
                  </Link>{" "}
                  e busque de novo.
                </p>
              </>
            )}
          </div>
          )}

          <div className="mb-3">
            <Label htmlFor="reason">Motivo do cancelamento</Label>
            <Input id="reason" autoFocus {...register("reason")} />
            <FieldError message={errors.reason?.message} />
          </div>

          <Button
            type="submit"
            disabled={isPending || (!skipCredit && !existingCustomer && !creditCustomer)}
            fullWidth={false}
            className="bg-red-700 px-4 hover:bg-red-800"
          >
            {isPending ? "Cancelando..." : "Confirmar cancelamento"}
          </Button>
        </form>
      )}

      {showDefect && (
        <div className="mt-4 max-w-md rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="mb-3 text-sm text-amber-900">
            Troca só deste item — o restante da venda não é afetado. Gera crédito de loja no valor
            do item pro cliente; o produto sai do estoque vendável.
          </p>
          <p className="mb-3 text-sm text-amber-900">
            Para entregar o mesmo produto novo: faça a venda no PDV para este cliente, pagando com o
            crédito de loja. A nota nova já sai com a data da primeira compra.
          </p>
          <FormBanner message={defectError} variant="error" />

          <div className="mb-3">
            <Label htmlFor="defect-item">Item com defeito</Label>
            <Select
              id="defect-item"
              value={defectItemId}
              onChange={(e) => {
                setDefectItemId(e.target.value);
                setDefectQuantity(1);
              }}
            >
              {reportableItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nameSnapshot} ({item.remaining} trocável{item.remaining > 1 ? "eis" : ""})
                </option>
              ))}
            </Select>
          </div>

          {selectedDefectItem && selectedDefectItem.remaining > 1 && (
            <div className="mb-3">
              <Label htmlFor="defect-quantity">Quantidade com defeito</Label>
              <input
                id="defect-quantity"
                type="number"
                min={1}
                max={selectedDefectItem.remaining}
                value={defectQuantity}
                onChange={(e) =>
                  setDefectQuantity(
                    Math.min(
                      selectedDefectItem.remaining,
                      Math.max(1, Number(e.target.value) || 1)
                    )
                  )
                }
                className="h-9 w-24 rounded border border-slate-300 px-2 text-sm"
              />
            </div>
          )}

          <div className="mb-3">
            <Label>Cliente que recebe o crédito</Label>
            {existingCustomer ? (
              <div className="rounded-md bg-white px-3 py-2 text-sm text-slate-700">
                <span className="font-medium text-slate-900">{existingCustomer.name}</span>
                <span className="ml-1 text-xs text-slate-400">(já vinculado à venda)</span>
              </div>
            ) : defectCustomer ? (
              <div className="flex items-center justify-between rounded-md bg-white px-3 py-2">
                <p className="text-sm font-medium text-slate-900">{defectCustomer.name}</p>
                <button
                  type="button"
                  onClick={() => setDefectCustomer(null)}
                  className="text-xs text-red-600 hover:underline"
                >
                  Remover
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <Input
                    autoComplete="off"
                    value={defectCustomerTerm}
                    onChange={(e) => setDefectCustomerTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        searchDefectCustomers();
                      }
                    }}
                    placeholder="Nome, CPF/CNPJ ou telefone"
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={searchDefectCustomers}
                    fullWidth={false}
                    className="shrink-0 px-3"
                  >
                    {isSearchingDefectCustomer ? "Buscando..." : "Buscar"}
                  </Button>
                </div>
                {defectCustomerResults.length > 0 && (
                  <div className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                    {defectCustomerResults.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setDefectCustomer(c);
                          setDefectCustomerResults([]);
                          setDefectCustomerTerm("");
                        }}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                      >
                        <span className="font-medium text-slate-900">{c.name}</span>
                        <span className="ml-2 text-xs text-slate-400">
                          {c.document ?? c.phone ?? ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  Cliente não cadastrado?{" "}
                  <Link href="/clientes/novo" target="_blank" className="underline">
                    Cadastre aqui
                  </Link>{" "}
                  e busque de novo.
                </p>
              </>
            )}
          </div>

          <div className="mb-3">
            <Label htmlFor="defect-reason">Motivo do defeito</Label>
            <Textarea
              id="defect-reason"
              rows={3}
              value={defectReason}
              onChange={(e) => setDefectReason(e.target.value)}
              placeholder="Descreva o defeito relatado pelo cliente"
            />
          </div>

          <div className="mb-3">
            <Label>Foto do produto com defeito</Label>
            <MultiImageUploadField value={defectPhotoUrls} onChange={setDefectPhotoUrls} />
          </div>

          <Button
            type="button"
            disabled={isReportingDefect}
            fullWidth={false}
            onClick={submitDefect}
            className="bg-amber-600 px-4 hover:bg-amber-700"
          >
            {isReportingDefect ? "Registrando..." : "Confirmar troca"}
          </Button>
        </div>
      )}
    </div>
  );
}
