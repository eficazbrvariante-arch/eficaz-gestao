"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { parseMoneyInput } from "@/modules/displays/transfer";
import { updateResellerFinanceAction } from "./actions";
import { useEditPanel } from "./edit-panel";

/** Limite de crédito, prazo dos acertos e bloqueios de reposição (só Admin edita). */
export function ResellerFinanceForm({
  resellerId,
  defaults,
  canEdit,
}: {
  resellerId: string;
  defaults: {
    creditLimit: number | null;
    paymentTermDays: number;
    blockRestockWhenOverdue: boolean;
    blockRestockWhenOverLimit: boolean;
  };
  canEdit: boolean;
}) {
  const router = useRouter();
  const panelSaved = useEditPanel();
  const [limit, setLimit] = useState(defaults.creditLimit !== null ? defaults.creditLimit.toFixed(2).replace(".", ",") : "");
  const [term, setTerm] = useState(String(defaults.paymentTermDays));
  const [overdue, setOverdue] = useState(defaults.blockRestockWhenOverdue);
  const [overLimit, setOverLimit] = useState(defaults.blockRestockWhenOverLimit);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function save() {
    setFeedback({});
    const creditLimit = limit.trim() ? parseMoneyInput(limit) : null;
    if (limit.trim() && creditLimit === null) {
      setFeedback({ error: "Limite inválido." });
      return;
    }
    startTransition(async () => {
      const result = await updateResellerFinanceAction(resellerId, {
        creditLimit,
        paymentTermDays: Number(term),
        blockRestockWhenOverdue: overdue,
        blockRestockWhenOverLimit: overLimit,
      });
      setFeedback(result);
      if (result.success) {
        panelSaved?.({ message: result.success });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3">
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="finance-limit">Limite de crédito (R$)</Label>
          <Input
            id="finance-limit"
            inputMode="decimal"
            placeholder="Sem limite"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            disabled={!canEdit}
          />
        </div>
        <div>
          <Label htmlFor="finance-term">Prazo para pagar o acerto (dias)</Label>
          <Input
            id="finance-term"
            type="number"
            min="0"
            max="180"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            disabled={!canEdit}
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} disabled={!canEdit} />
        Bloquear reposição quando tiver acerto vencido
      </label>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={overLimit} onChange={(e) => setOverLimit(e.target.checked)} disabled={!canEdit} />
        Bloquear reposição quando passar do limite
      </label>
      <p className="text-xs text-text-secondary">
        Com bloqueio, o portal recusa o pedido de reposição e a carga na loja só sai com a confirmação do Admin (fica
        na auditoria).
      </p>
      {canEdit ? (
        <Button type="button" variant="brand" fullWidth={false} onClick={save} disabled={isPending}>
          {isPending ? "Salvando..." : "Salvar configuração financeira"}
        </Button>
      ) : (
        <p className="text-xs text-text-secondary">Só o Admin altera limite, prazo e bloqueios.</p>
      )}
    </div>
  );
}
