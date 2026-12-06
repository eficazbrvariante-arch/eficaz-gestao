"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { toggleSaleCommissionAction } from "../actions";

/** Só ADMIN vê — liga/desliga a comissão desta venda (ver `toggleSaleCommissionAction`). */
export function CommissionToggleButton({
  saleId,
  commissionDisabled,
}: {
  saleId: string;
  commissionDisabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ text: string; variant: "error" | "success" } | null>(null);

  function handleClick() {
    const disable = !commissionDisabled;
    const confirmText = disable
      ? "Desativar a comissão desta venda? Ela deixa de gerar comissão, sai do ranking e do histórico do vendedor, e só fica visível para o administrador (Relatórios e Analytics)."
      : "Reativar a comissão desta venda? Ela volta a gerar comissão e a aparecer para o vendedor.";
    if (!window.confirm(confirmText)) return;

    startTransition(async () => {
      const result = await toggleSaleCommissionAction(saleId, disable);
      if ("error" in result && result.error) setMessage({ text: result.error, variant: "error" });
      else if (result.success) setMessage({ text: result.success, variant: "success" });
    });
  }

  return (
    <div className="mt-3">
      {message && <FormBanner message={message.text} variant={message.variant} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant={commissionDisabled ? "secondary" : "danger"}
          fullWidth={false}
          disabled={pending}
          onClick={handleClick}
        >
          {pending
            ? "Salvando..."
            : commissionDisabled
              ? "Reativar comissão desta venda"
              : "Desativar comissão desta venda"}
        </Button>
        {commissionDisabled && (
          <span className="rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800">
            Comissão desativada — visível só para o administrador
          </span>
        )}
      </div>
    </div>
  );
}
