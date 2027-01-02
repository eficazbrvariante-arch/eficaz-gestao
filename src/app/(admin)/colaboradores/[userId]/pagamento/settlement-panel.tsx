"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBRL, formatDateTime, formatISODate } from "@/lib/format";
import { computeSettlementTotals, suggestTransport, TRANSPORT_PER_DAY } from "@/lib/settlement-totals";
import { EMPLOYEE_LEDGER_TYPE_LABELS, type EmployeeLedgerTypeValue } from "@/lib/validations/employee-ledger";
import { formatWorkedMinutes } from "@/modules/attendance/attendance-rules";
import type { HourlyPaymentPreview, WorkedDay } from "@/modules/employees/hourly-payment-service";
import type { SettlementHistoryRow } from "@/modules/employees/settlement-service";
import { PERIOD_PICKER_DIRTY_EVENT } from "../../../relatorios/report-nav";
import {
  deleteEmployeeLedgerEntryAction,
  registerSettlementAction,
  revertSettlementAction,
  setHourlyRateAction,
} from "../../actions";

export type PendingItem = {
  id: string;
  type: EmployeeLedgerTypeValue;
  amount: number;
  description: string | null;
  createdAt: Date;
  /** Últimas horas lançadas: dá pra apagar e calcular de novo. */
  canRecalculate: boolean;
};

type Feedback = { type: "success" | "error"; message: string };

const isDebt = (type: EmployeeLedgerTypeValue) => type === "ADVANCE" || type === "PURCHASE";
const card = "rounded-xl border border-slate-200 bg-white shadow-sm";

/** Linha do painel: o que é, a explicação e o valor à direita. */
function Row({
  label,
  hint,
  value,
  muted,
  toggle,
}: {
  label: string;
  hint?: ReactNode;
  value: string;
  muted?: boolean;
  toggle?: { id: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void };
}) {
  const text = (
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-slate-900">{label}</span>
      {hint && <span className="block text-xs text-slate-600">{hint}</span>}
    </span>
  );
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      {toggle ? (
        <label htmlFor={toggle.id} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3">
          <Checkbox
            id={toggle.id}
            checked={toggle.checked}
            disabled={toggle.disabled}
            onChange={(event) => toggle.onChange(event.target.checked)}
            className="h-5 w-5 shrink-0"
          />
          {text}
        </label>
      ) : (
        text
      )}
      <span className={`shrink-0 text-base font-semibold ${muted ? "text-slate-500 line-through" : "text-slate-900"}`}>
        {value}
      </span>
    </div>
  );
}

export function SettlementPanel({
  userId,
  userName,
  from,
  to,
  hourlyRate,
  canEditRate,
  canPayCommission,
  hours,
  workedDays,
  commission,
  pending,
  settlements,
}: {
  userId: string;
  userName: string;
  from: string;
  to: string;
  hourlyRate: number;
  canEditRate: boolean;
  canPayCommission: boolean;
  hours: HourlyPaymentPreview;
  workedDays: WorkedDay[];
  commission: { unpaidAmount: number; unpaidCount: number; paidAmount: number };
  pending: PendingItem[];
  settlements: SettlementHistoryRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>();
  const [includeHours, setIncludeHours] = useState(true);
  const [includeCommission, setIncludeCommission] = useState(canPayCommission);
  const [includeDeductions, setIncludeDeductions] = useState(true);
  const [settleRemainder, setSettleRemainder] = useState(false);
  // Passagem digitada à mão; vale só para o período em que foi digitada.
  const [typedTransport, setTypedTransport] = useState<{ period: string; value: string } | null>(null);
  const [rateInput, setRateInput] = useState(String(hourlyRate));
  const [confirmPay, setConfirmPay] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState<{ row: SettlementHistoryRow; edit: boolean } | null>(null);
  const [pickerDirty, setPickerDirty] = useState(false);

  useEffect(() => {
    const onDirty = (event: Event) => setPickerDirty(Boolean((event as CustomEvent<boolean>).detail));
    window.addEventListener(PERIOD_PICKER_DIRTY_EVENT, onDirty);
    return () => window.removeEventListener(PERIOD_PICKER_DIRTY_EVENT, onDirty);
  }, []);

  const periodKey = `${from}_${to}`;
  // Sem Horas marcado, os dias continuam em aberto: a passagem deles vai junto depois.
  const suggested = suggestTransport(includeHours ? hours.days : []);
  const transportInput =
    typedTransport?.period === periodKey
      ? typedTransport.value
      : suggested.amount > 0
        ? suggested.amount.toFixed(2)
        : "";
  const transport = Math.round(Math.max(0, Number(transportInput) || 0) * 100) / 100;
  const previous = pending.filter((entry) => !isDebt(entry.type));
  const total = (entries: PendingItem[]) => entries.reduce((sum, entry) => sum + entry.amount, 0);
  const advance = total(pending.filter((entry) => entry.type === "ADVANCE"));
  const purchase = total(pending.filter((entry) => entry.type === "PURCHASE"));
  const debts = advance + purchase;
  const base = {
    hours: includeHours ? hours.amount : 0,
    commission: includeCommission ? commission.unpaidAmount : 0,
    transport,
    previousCredits: total(previous),
    debts,
    includeDeductions,
  };
  // A diferença só existe quando a dívida passa do que há a pagar.
  const shortfall = computeSettlementTotals({ ...base, settleRemainder: false }).remainingDebt;
  const quitAll = settleRemainder && shortfall > 0;
  const totals = computeSettlementTotals({ ...base, settleRemainder: quitAll });

  const period = from === to ? formatISODate(from) : `${formatISODate(from)} a ${formatISODate(to)}`;
  const blocked = pickerDirty
    ? "Você mudou as datas. Clique em Aplicar antes de pagar."
    : includeHours && hours.hasIncompleteDays
      ? "Tem dia sem a saída batida. Corrija no Ponto, ou desmarque Horas para pagar só o resto."
      : includeHours && hours.hasOpenToday
        ? "O expediente de hoje ainda está aberto. Espere a saída, escolha o período até ontem ou desmarque Horas."
        : includeHours && hours.totalMinutes > 0 && hourlyRate <= 0
          ? "Falta configurar o valor por hora, mais abaixo."
          : null;
  const nothing = totals.credits <= 0 && totals.deducted <= 0;
  const payLabel =
    totals.net < 0
      ? `Quitar · recebi ${formatBRL(-totals.net)}`
      : totals.net === 0
        ? "Quitar · R$ 0,00"
        : `Pagar ${formatBRL(totals.net)}`;

  function run(action: () => Promise<{ error: string } | { success?: string } | undefined>, done?: () => void) {
    setFeedback(undefined);
    startTransition(async () => {
      const result = await action();
      setConfirmPay(false);
      setConfirmRevert(null);
      if (result && "error" in result) {
        setFeedback({ type: "error", message: result.error });
      } else {
        setFeedback({ type: "success", message: result?.success ?? "Pronto." });
        done?.();
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
      router.refresh();
    });
  }

  function pay() {
    run(
      () =>
        registerSettlementAction({
          userId,
          from,
          to,
          includeHours,
          includeCommission,
          includeDeductions,
          transportAmount: transport,
          settleRemainder: quitAll,
          expectedNet: totals.net,
        }),
      () => {
        setTypedTransport(null);
        setSettleRemainder(false);
      }
    );
  }

  function revert(row: SettlementHistoryRow, edit: boolean) {
    run(async () => {
      const result = await revertSettlementAction(userId, row.key, edit);
      if (!("error" in result) && edit) {
        const { reopen } = result;
        setIncludeHours(reopen.hours);
        setIncludeCommission(reopen.commission && canPayCommission);
        setIncludeDeductions(reopen.deductions);
        setSettleRemainder(row.net < 0);
        // Editar mostra a passagem que foi paga, não a sugestão.
        setTypedTransport(
          reopen.hours || reopen.transport > 0
            ? {
                period: reopen.from && reopen.to ? `${reopen.from}_${reopen.to}` : periodKey,
                value: reopen.transport > 0 ? reopen.transport.toFixed(2) : "",
              }
            : null
        );
        if (reopen.from && reopen.to) {
          router.push(`/colaboradores/${userId}/pagamento?de=${reopen.from}&ate=${reopen.to}`);
        }
      }
      return result;
    });
  }

  return (
    <div className="space-y-6">
      <FormBanner message={feedback?.message} variant={feedback?.type} />

      <section aria-labelledby="titulo-pagamento" className={card}>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 id="titulo-pagamento" className="text-base font-bold text-slate-900">
            A pagar · {period}
          </h2>
          <p className="text-xs text-slate-600">Desmarque o que não quiser pagar agora.</p>
        </div>

        <div className="divide-y divide-slate-100 px-4">
          <Row
            label="Horas trabalhadas"
            hint={
              hours.fullyCovered
                ? `Já lançadas até ${formatISODate(hours.coveredThrough ?? to)}`
                : `${formatWorkedMinutes(hours.totalMinutes)} × ${formatBRL(hourlyRate)}${
                    hours.effectiveFrom > from ? ` · a partir de ${formatISODate(hours.effectiveFrom)}` : ""
                  }`
            }
            value={formatBRL(hours.amount)}
            muted={!includeHours}
            toggle={{ id: "incluir-horas", checked: includeHours, disabled: isPending, onChange: setIncludeHours }}
          />
          <Row
            label="Comissão de venda"
            hint={
              <>
                {commission.unpaidCount} venda(s) a pagar
                {commission.paidAmount > 0 && ` · já pago no período: ${formatBRL(commission.paidAmount)}`}
                {!canPayCommission && " · só o Administrador paga comissão"}
              </>
            }
            value={formatBRL(commission.unpaidAmount)}
            muted={!includeCommission}
            toggle={{
              id: "incluir-comissao",
              checked: includeCommission,
              disabled: isPending || !canPayCommission,
              onChange: setIncludeCommission,
            }}
          />
          <div className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <Label htmlFor="passagem" className="mb-0 text-sm font-semibold text-slate-900">
                Passagem (opcional)
              </Label>
              {suggested.days > 0 && (
                <p id="passagem-dica" className="text-xs text-slate-600">
                  {suggested.days} {suggested.days === 1 ? "dia" : "dias"} × {formatBRL(TRANSPORT_PER_DAY)} ={" "}
                  {formatBRL(suggested.amount)}. Pode mudar ou apagar.
                </p>
              )}
            </div>
            <Input
              id="passagem"
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              value={transportInput}
              aria-describedby={suggested.days > 0 ? "passagem-dica" : undefined}
              disabled={isPending}
              onChange={(event) => setTypedTransport({ period: periodKey, value: event.target.value })}
              className="w-28 text-right"
            />
          </div>
          {previous.map((entry) => (
            <div key={entry.id}>
              <Row
                label={`${EMPLOYEE_LEDGER_TYPE_LABELS[entry.type]} (já lançado)`}
                hint={entry.description ?? `Lançado em ${formatDateTime(entry.createdAt)}`}
                value={formatBRL(entry.amount)}
              />
              {entry.canRecalculate && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => run(() => deleteEmployeeLedgerEntryAction(entry.id))}
                  className="-mt-2 mb-2 min-h-11 text-xs font-medium text-slate-700 underline disabled:opacity-50"
                >
                  Calcular essas horas de novo
                </button>
              )}
            </div>
          ))}
          <Row
            label="Descontos"
            hint={
              debts > 0
                ? [
                    advance > 0 && `Adiantamento ${formatBRL(advance)}`,
                    purchase > 0 && `Mercadoria ${formatBRL(purchase)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "Não deve nada à loja"
            }
            value={debts > 0 ? `- ${formatBRL(debts)}` : formatBRL(0)}
            muted={!includeDeductions && debts > 0}
            toggle={
              debts > 0
                ? {
                    id: "incluir-descontos",
                    checked: includeDeductions,
                    disabled: isPending,
                    onChange: setIncludeDeductions,
                  }
                : undefined
            }
          />
        </div>

        {shortfall > 0 && (
          <div className="mx-4 mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p>
              A dívida é maior que o pagamento. Faltam <strong>{formatBRL(shortfall)}</strong>.
            </p>
            <label htmlFor="quitar-resto" className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
              <Checkbox
                id="quitar-resto"
                checked={settleRemainder}
                disabled={isPending}
                onChange={(event) => setSettleRemainder(event.target.checked)}
                className="h-5 w-5 shrink-0"
              />
              {userName} já me pagou essa diferença. Quitar tudo.
            </label>
            {!settleRemainder && <p className="text-xs">Sem marcar, esse resto continua pendente para a próxima vez.</p>}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-b-xl border-t border-slate-200 bg-slate-50 px-4 py-4">
          <div>
            <p className="text-sm font-medium text-slate-700">
              {totals.net < 0 ? `Total que ${userName} paga à loja` : `Total a pagar a ${userName}`}
            </p>
            <p className="text-3xl font-bold text-slate-900" data-testid="total-acerto">
              {formatBRL(Math.abs(totals.net))}
            </p>
          </div>
          <Button
            type="button"
            variant="brand"
            fullWidth={false}
            disabled={isPending || nothing || blocked !== null}
            onClick={() => setConfirmPay(true)}
            className="min-h-12 w-full px-6 text-base sm:w-auto"
          >
            {nothing ? "Nada a pagar" : payLabel}
          </Button>
          {blocked && <p className="w-full text-sm font-medium text-red-700">{blocked}</p>}
        </div>
      </section>

      <section aria-labelledby="titulo-dias" className={card}>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 id="titulo-dias" className="text-base font-bold text-slate-900">
            Dias trabalhados · {period}
          </h2>
        </div>
        {workedDays.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-600">Nenhum dia trabalhado neste período.</p>
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {workedDays.map((day) => (
                <li key={day.date} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-slate-900">
                  <span>
                    {formatISODate(day.date)}
                    {day.status !== "OPEN" && (
                      <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-900">
                        {day.status === "PAID" ? "Pago" : "Já lançado"}
                      </span>
                    )}
                  </span>
                  {day.incomplete ? (
                    <Link href={`/ponto/colaborador/${userId}`} className="text-right font-medium text-red-700 underline">
                      Falta a saída — corrigir no Ponto
                    </Link>
                  ) : (
                    <span className="shrink-0 font-semibold">{formatWorkedMinutes(day.workedMinutes)}</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-3 rounded-b-xl border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-900">
              <span>
                Total: {workedDays.length} {workedDays.length === 1 ? "dia" : "dias"}
              </span>
              <span>{formatWorkedMinutes(workedDays.reduce((sum, day) => sum + day.workedMinutes, 0))}</span>
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="titulo-historico" className={card}>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 id="titulo-historico" className="text-base font-bold text-slate-900">
            Pagamentos feitos
          </h2>
        </div>
        {settlements.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-slate-600">Nenhum pagamento ainda.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {settlements.map((row) => (
              <li key={row.key} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{formatDateTime(row.paidAt)}</p>
                  <p className="text-base font-bold text-slate-900">
                    {row.net < 0 ? `Pagou à loja ${formatBRL(-row.net)}` : formatBRL(row.net)}
                  </p>
                </div>
                <ul className="mt-1 space-y-1 text-xs text-slate-700">
                  {row.items.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3">
                      <span className="min-w-0">
                        {EMPLOYEE_LEDGER_TYPE_LABELS[item.type]}
                        {item.description && <span className="text-slate-500"> · {item.description}</span>}
                      </span>
                      <span className="shrink-0">
                        {item.isDebt ? "- " : ""}
                        {formatBRL(item.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
                {(canPayCommission || !row.hasCommission) && (
                  <div className="mt-2 flex gap-2">
                    {row.credits > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        fullWidth={false}
                        disabled={isPending}
                        onClick={() => setConfirmRevert({ row, edit: true })}
                        className="min-h-11 px-4 text-sm"
                      >
                        Editar
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      fullWidth={false}
                      disabled={isPending}
                      onClick={() => setConfirmRevert({ row, edit: false })}
                      className="min-h-11 px-4 text-sm"
                    >
                      Reverter
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Link
        href={`/colaboradores/${userId}/comissao?de=${from}&ate=${to}`}
        className={`${card} flex min-h-11 items-center justify-between px-4 py-3 text-sm font-semibold text-slate-900 hover:underline`}
      >
        <span>Ver as vendas da comissão e a faixa do Ranking</span>
        <span aria-hidden="true">→</span>
      </Link>

      <div className={`${card} p-4`}>
        <Label htmlFor="valor-hora" className="text-slate-900">Valor por hora (R$)</Label>
        <div className="flex items-center gap-3">
          <Input
            id="valor-hora"
            type="number"
            step="0.01"
            min={0}
            value={rateInput}
            disabled={!canEditRate || isPending}
            onChange={(event) => setRateInput(event.target.value)}
            className="w-32"
          />
          {canEditRate && (
            <Button
              type="button"
              variant="secondary"
              fullWidth={false}
              disabled={isPending}
              onClick={() => run(() => setHourlyRateAction({ userId, hourlyRate: Number(rateInput) }))}
              className="px-4"
            >
              Salvar
            </Button>
          )}
        </div>
        {!canEditRate && <p className="mt-1 text-xs text-slate-600">Somente o Administrador pode alterar.</p>}
      </div>

      <Dialog
        open={confirmPay}
        onClose={() => setConfirmPay(false)}
        title={`Confirmar pagamento — ${userName}`}
        footer={
          <>
            <Button type="button" variant="secondary" fullWidth={false} onClick={() => setConfirmPay(false)}>
              Cancelar
            </Button>
            <Button type="button" variant="brand" fullWidth={false} disabled={isPending} onClick={pay}>
              {isPending ? "Gravando..." : "Confirmar"}
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">{period}</p>
        <p className="my-2 text-2xl font-bold text-foreground">{payLabel}</p>
        <p className="text-sm text-text-secondary">
          A receber: {formatBRL(totals.credits)}. Descontos quitados: {formatBRL(totals.deducted)}.
        </p>
        <p className="mt-2 text-sm text-text-secondary">
          {totals.remainingDebt > 0
            ? `Ainda fica devendo ${formatBRL(totals.remainingDebt)} à loja.`
            : !includeDeductions && debts > 0
              ? `Os descontos de ${formatBRL(debts)} continuam pendentes.`
              : "Tudo que está marcado fica quitado dos dois lados."}{" "}
          Dá para editar ou reverter depois.
        </p>
      </Dialog>

      <Dialog
        open={confirmRevert !== null}
        onClose={() => setConfirmRevert(null)}
        title={confirmRevert?.edit ? "Editar pagamento" : "Reverter pagamento"}
        footer={
          <>
            <Button type="button" variant="secondary" fullWidth={false} onClick={() => setConfirmRevert(null)}>
              Voltar
            </Button>
            <Button
              type="button"
              variant={confirmRevert?.edit ? "brand" : "danger"}
              fullWidth={false}
              disabled={isPending}
              onClick={() => confirmRevert && revert(confirmRevert.row, confirmRevert.edit)}
            >
              {isPending ? "Aguarde..." : confirmRevert?.edit ? "Abrir para editar" : "Reverter"}
            </Button>
          </>
        }
      >
        {confirmRevert && (
          <p className="text-sm text-text-secondary">
            Pagamento de {formatDateTime(confirmRevert.row.paidAt)}, {formatBRL(Math.abs(confirmRevert.row.net))}.{" "}
            {confirmRevert.edit
              ? "Ele volta a ficar em aberto, com o mesmo período na tela. Corrija e pague de novo."
              : "As horas, as vendas e os descontos dele voltam a ficar em aberto."}
          </p>
        )}
      </Dialog>
    </div>
  );
}
