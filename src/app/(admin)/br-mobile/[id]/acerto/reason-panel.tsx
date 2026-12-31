"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { restorePaymentAction, undoMobileSettlementAction } from "../../actions";

type Result = { error?: string; success?: string };

/** Botão que abre um campo de motivo antes de fazer uma correção financeira. */
export function ReasonPanel({
  label,
  warning,
  confirmLabel,
  referenceLabel,
  action,
  disabled,
}: {
  label: string;
  warning: ReactNode;
  confirmLabel: string;
  /** Pede também o número do pagamento. */
  referenceLabel?: string;
  action: (values: { reason: string; reference: string }) => Promise<Result>;
  disabled?: boolean;
}) {
  const showToast = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  if (!open) {
    return (
      <Button type="button" variant="secondary" fullWidth={false} className="min-h-11" disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }

  function submit() {
    startTransition(async () => {
      try {
        const result = await action({ reason, reference });
        setError(result.error);
        if (result.success) {
          showToast(result.success);
          setOpen(false);
          setReason("");
          setReference("");
        }
      } catch {
        setError("A conexão falhou. Atualize a tela e confira antes de repetir.");
      }
    });
  }

  return (
    <div className="mt-2 w-full space-y-3 rounded-xl border border-warning/50 bg-warning/10 p-3">
      <p className="text-sm text-foreground">{warning}</p>
      {referenceLabel && (
        <div>
          <Label htmlFor={`${id}-ref`}>{referenceLabel}</Label>
          <Input id={`${id}-ref`} maxLength={64} value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
      )}
      <div>
        <Label htmlFor={`${id}-reason`}>Motivo (fica no histórico)</Label>
        <Input id={`${id}-reason`} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <FormBanner message={error} variant="error" />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="brand" fullWidth={false} className="min-h-11" disabled={isPending || reason.trim().length < 5} onClick={submit}>
          {isPending ? "Gravando..." : confirmLabel}
        </Button>
        <Button type="button" variant="secondary" fullWidth={false} className="min-h-11" disabled={isPending} onClick={() => setOpen(false)}>
          Voltar
        </Button>
      </div>
    </div>
  );
}

export function UndoSettlement({ resellerId, settlementId, warning }: { resellerId: string; settlementId: string; warning: string }) {
  return (
    <ReasonPanel
      label="Desfazer acerto"
      warning={warning}
      confirmLabel="Desfazer este acerto"
      action={({ reason }) => undoMobileSettlementAction(resellerId, settlementId, reason)}
    />
  );
}

export function PaymentFound({ resellerId, saleId, warning }: { resellerId: string; saleId: string; warning: string }) {
  return (
    <ReasonPanel
      label="O pagamento apareceu"
      warning={warning}
      confirmLabel="Confirmar pagamento achado"
      referenceLabel="Número do pagamento (NSU, autorização ou código do Pix)"
      action={(values) => restorePaymentAction(resellerId, saleId, values)}
    />
  );
}
