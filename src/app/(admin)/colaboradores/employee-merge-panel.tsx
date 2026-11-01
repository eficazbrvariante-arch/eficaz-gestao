"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatBRL, formatDateTime, formatISODate } from "@/lib/format";
import { formatWorkedMinutes } from "@/modules/attendance/attendance-rules";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormBanner } from "@/components/ui/form-banner";
import type { EmployeeMergePreview, EmployeeMergeRow } from "@/modules/employees/employee-merge-service";
import { mergeEmployeesAction, previewEmployeeMergeAction } from "./actions";

export type EmployeeMergeOption = { id: string; label: string; active: boolean };

/** Unificação de cadastros duplicados — só Admin (ver `mergeEmployees`). */
export function EmployeeMergePanel({
  options,
  merges,
}: {
  options: EmployeeMergeOption[];
  merges: EmployeeMergeRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string }>();
  const [sourceA, setSourceA] = useState("");
  const [sourceB, setSourceB] = useState("");
  const [targetId, setTargetId] = useState("");
  const [moveSales, setMoveSales] = useState<boolean | null>(null);
  const [preview, setPreview] = useState<EmployeeMergePreview | null>(null);
  const [confirming, setConfirming] = useState(false);

  function changeSelection(setter: (value: string) => void, value: string) {
    setter(value);
    setPreview(null);
    setFeedback(undefined);
  }

  function handlePreview() {
    setFeedback(undefined);
    startTransition(async () => {
      const result = await previewEmployeeMergeAction({
        sourceUserIds: [sourceA, sourceB],
        targetUserId: targetId,
      });
      if ("error" in result) {
        setPreview(null);
        setFeedback({ type: "error", message: result.error });
        return;
      }
      setPreview(result.preview);
    });
  }

  function handleMerge() {
    if (moveSales === null) return;
    setFeedback(undefined);
    startTransition(async () => {
      const result = await mergeEmployeesAction({
        sourceUserIds: [sourceA, sourceB],
        targetUserId: targetId,
        moveSales,
      });
      setConfirming(false);
      if ("error" in result) {
        setFeedback({ type: "error", message: result.error });
        return;
      }
      setFeedback({ type: "success", message: result.success });
      setPreview(null);
      setSourceA("");
      setSourceB("");
      setTargetId("");
      setMoveSales(null);
      router.refresh();
    });
  }

  const canPreview = sourceA && sourceB && targetId;
  const salesTotal = preview?.sources.reduce((sum, source) => sum + source.salesTotal, 0) ?? 0;
  const salesCount = preview?.sources.reduce((sum, source) => sum + source.sales, 0) ?? 0;
  const attendanceCount = preview?.sources.reduce((sum, source) => sum + source.attendanceEntries, 0) ?? 0;
  const ledgerCount =
    preview?.sources.reduce(
      (sum, source) => sum + source.ledgerEntries - (moveSales ? 0 : source.commissionPayments),
      0
    ) ?? 0;

  return (
    <div className="mt-6 space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-slate-900">Unificar cadastros duplicados</p>
            <p className="text-xs text-slate-500">
              Junta dois cadastros da mesma pessoa em um cadastro novo. Só o Administrador vê os antigos depois.
            </p>
          </div>
          <Button type="button" variant="secondary" fullWidth={false} onClick={() => setOpen((v) => !v)} className="px-4">
            {open ? "Fechar" : "Unificar"}
          </Button>
        </div>

        {open && (
          <div className="mt-4 space-y-4">
            <FormBanner message={feedback?.message} variant={feedback?.type} />
            <p className="text-xs text-slate-500">
              Antes, crie o cadastro novo em{" "}
              <Link href="/usuarios" className="font-medium text-slate-700 hover:underline">
                Usuários
              </Link>{" "}
              (ex.: Robson 2) e configure o valor por hora dele.
            </p>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div>
                <Label htmlFor="merge-source-a">Cadastro antigo 1</Label>
                <Select id="merge-source-a" value={sourceA} onChange={(e) => changeSelection(setSourceA, e.target.value)}>
                  <option value="">Selecione</option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id} disabled={option.id === sourceB || option.id === targetId}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="merge-source-b">Cadastro antigo 2</Label>
                <Select id="merge-source-b" value={sourceB} onChange={(e) => changeSelection(setSourceB, e.target.value)}>
                  <option value="">Selecione</option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id} disabled={option.id === sourceA || option.id === targetId}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="merge-target">Cadastro novo (destino)</Label>
                <Select id="merge-target" value={targetId} onChange={(e) => changeSelection(setTargetId, e.target.value)}>
                  <option value="">Selecione</option>
                  {options
                    .filter((option) => option.active)
                    .map((option) => (
                      <option key={option.id} value={option.id} disabled={option.id === sourceA || option.id === sourceB}>
                        {option.label}
                      </option>
                    ))}
                </Select>
              </div>
            </div>

            <Button
              type="button"
              variant="secondary"
              fullWidth={false}
              disabled={isPending || !canPreview}
              onClick={handlePreview}
              className="px-4"
            >
              Ver conferência
            </Button>

            {preview && (
              <div className="space-y-4 border-t border-slate-100 pt-4">
                <div className="overflow-x-auto rounded-md border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="px-3 py-2 font-medium">Cadastro</th>
                        <th className="px-3 py-2 text-right font-medium">Marcações de ponto</th>
                        <th className="px-3 py-2 text-right font-medium">Horas</th>
                        <th className="px-3 py-2 text-right font-medium">Lançamentos</th>
                        <th className="px-3 py-2 text-right font-medium">Vendas</th>
                        <th className="px-3 py-2 font-medium">Horas pagas até</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.sources.map((source, index) => (
                        <tr key={source.userId} className="border-b border-slate-100">
                          <td className="px-3 py-2 text-slate-900">
                            {source.name} (antigo {index + 1})
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">{source.attendanceEntries}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{formatWorkedMinutes(source.workedMinutes)}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{source.ledgerEntries}</td>
                          <td className="px-3 py-2 text-right text-slate-700">
                            {source.sales} — {formatBRL(source.salesTotal)}
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            {source.coveredThrough ? formatISODate(source.coveredThrough) : "Nenhum pagamento"}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-semibold">
                        <td className="px-3 py-2 text-slate-900">{preview.target.name} vai ficar com</td>
                        <td className="px-3 py-2 text-right text-slate-900">{attendanceCount}</td>
                        <td className="px-3 py-2 text-right text-slate-900">
                          {formatWorkedMinutes(preview.mergedWorkedMinutes)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-900">
                          {moveSales === null ? "—" : ledgerCount + (preview.uncoveredMinutes > 0 ? 1 : 0)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-900">
                          {moveSales === null ? "—" : moveSales ? `${salesCount} — ${formatBRL(salesTotal)}` : "0"}
                        </td>
                        <td className="px-3 py-2" />
                      </tr>
                    </tbody>
                  </table>
                </div>

                {preview.uncoveredMinutes > 0 && (
                  <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
                    Horas ainda não pagas: {formatWorkedMinutes(preview.uncoveredMinutes)}, de{" "}
                    {formatISODate(preview.uncoveredFrom!)} a {formatISODate(preview.uncoveredTo!)}. Total:{" "}
                    {formatBRL(preview.uncoveredAmount)}. Esse valor entra como lançamento pendente em{" "}
                    {preview.target.name}.
                  </p>
                )}

                {preview.warnings.map((warning) => (
                  <p key={warning} className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
                    {warning}
                  </p>
                ))}

                {preview.blockers.map((blocker) => (
                  <p key={blocker} className="rounded-md bg-red-50 p-3 text-sm text-red-700">
                    {blocker}
                  </p>
                ))}

                <fieldset className="space-y-2">
                  <legend className="mb-1 text-sm font-semibold text-slate-900">O que fazer com as vendas?</legend>
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input
                      type="radio"
                      name="merge-sales"
                      className="mt-1"
                      checked={moveSales === true}
                      onChange={() => setMoveSales(true)}
                    />
                    <span>
                      <span className="font-medium">Passar para {preview.target.name}.</span> Muda só o vendedor de cada
                      venda, e a lista de quem era cada uma fica guardada. Os cadastros antigos deixam de mostrar essas
                      vendas.
                      {preview.commissionMonthsAffected.length > 0 &&
                        ` Em ${preview.commissionMonthsAffected.join(", ")} os dois cadastros venderam: somar pode mudar a faixa e o valor da comissão desses meses.`}
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input
                      type="radio"
                      name="merge-sales"
                      className="mt-1"
                      checked={moveSales === false}
                      onChange={() => setMoveSales(false)}
                    />
                    <span>
                      <span className="font-medium">Deixar nos cadastros antigos.</span> Eles ficam 100% iguais, mas{" "}
                      {preview.target.name} começa sem vendas e sem comissão antiga.
                    </span>
                  </label>
                </fieldset>

                <Button
                  type="button"
                  variant="brand"
                  fullWidth={false}
                  disabled={isPending || moveSales === null || preview.blockers.length > 0}
                  onClick={() => setConfirming(true)}
                  className="px-4"
                >
                  Unificar cadastros
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {merges.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="mb-1 text-sm font-semibold text-slate-900">Cadastros unificados</p>
          <p className="mb-3 text-xs text-slate-500">
            Os cadastros antigos ficam guardados para conferência: sem login, fora de listas e somas. Só o Administrador
            vê esta parte.
          </p>
          <div className="space-y-4">
            {merges.map((merge) => (
              <div key={merge.id} className="overflow-x-auto rounded-md border border-slate-200">
                <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  Feita em {formatDateTime(merge.createdAt)} —{" "}
                  {merge.moveSales ? "vendas passadas para o cadastro novo" : "vendas deixadas nos cadastros antigos"}
                </p>
                <table className="w-full text-sm">
                  <thead className="border-b border-slate-200 text-left text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Cadastro</th>
                      <th className="px-3 py-2 text-right font-medium">Marcações de ponto</th>
                      <th className="px-3 py-2 text-right font-medium">Lançamentos</th>
                      <th className="px-3 py-2 text-right font-medium">Vendas</th>
                      <th className="px-3 py-2 font-medium">Ver</th>
                    </tr>
                  </thead>
                  <tbody>
                    {merge.rows.map((row) => (
                      <tr key={row.userId} className={row.isTarget ? "bg-slate-50 font-semibold" : "border-b border-slate-100"}>
                        <td className="px-3 py-2 text-slate-900">
                          {row.name} {row.isTarget ? "(novo)" : "(antigo)"}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-700">{row.attendanceEntries}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{row.ledgerEntries}</td>
                        <td className="px-3 py-2 text-right text-slate-700">
                          {row.sales} — {formatBRL(row.salesTotal)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs font-medium text-slate-700">
                          <Link href={`/ponto/colaborador/${row.userId}`} className="hover:underline">
                            Ponto
                          </Link>
                          {" · "}
                          <Link href={`/colaboradores/${row.userId}/horas`} className="hover:underline">
                            Horas
                          </Link>
                          {" · "}
                          <Link href={`/colaboradores/${row.userId}/comissao`} className="hover:underline">
                            Comissão
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Unificar cadastros"
        description={
          preview
            ? `${preview.target.name} recebe a cópia do ponto e dos lançamentos. ${
                moveSales ? `${salesCount} venda(s) passam para ${preview.target.name}. ` : "As vendas ficam nos cadastros antigos. "
              }Os dois cadastros antigos ficam arquivados, sem login e sem poder reativar.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" fullWidth={false} onClick={() => setConfirming(false)}>
              Cancelar
            </Button>
            <Button variant="brand" fullWidth={false} disabled={isPending} onClick={handleMerge}>
              Confirmar
            </Button>
          </>
        }
      />
    </div>
  );
}
