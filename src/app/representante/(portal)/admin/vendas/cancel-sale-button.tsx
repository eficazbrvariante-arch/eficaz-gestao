"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelSaleAction } from "../../../actions";

export function CancelSaleButton({ saleId, number }: { saleId: string; number: number }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function onClick() {
    const reason = window.prompt(
      `Cancelar a venda nº ${number}? Os produtos voltam para o expositor.\n\nMotivo (opcional):`,
      ""
    );
    if (reason === null) return;
    startTransition(async () => {
      const result = await cancelSaleAction(saleId, reason);
      window.alert(result.error ?? result.success);
      router.refresh();
    });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isPending}
      className="rounded-lg border border-red-200 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
    >
      {isPending ? "..." : "Cancelar venda"}
    </button>
  );
}
