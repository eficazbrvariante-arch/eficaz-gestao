"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { cancelShipmentAction } from "../actions";

export function CancelShipmentButton({ shipmentId, units }: { shipmentId: string; units: number }) {
  const showToast = useToast();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function cancel() {
    if (!window.confirm(`Cancelar este envio? ${units} un. voltam para o estoque da loja.`)) return;
    startTransition(async () => {
      const result = await cancelShipmentAction(shipmentId);
      setError(result.error);
      if (result.success) showToast(result.success);
    });
  }

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={cancel}
        disabled={isPending}
        className="min-h-11 rounded-lg border border-danger/60 px-4 text-sm font-semibold text-foreground hover:bg-danger/10 disabled:opacity-50"
      >
        {isPending ? "Cancelando..." : "Cancelar envio e devolver à loja"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
