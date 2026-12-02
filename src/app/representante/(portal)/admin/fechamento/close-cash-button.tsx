"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { closeCashAction } from "../../../actions";

export function CloseCashButton({ total }: { total: string }) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function onClick() {
    if (!window.confirm(`Fechar o caixa com ${total} em vendas?`)) return;
    startTransition(async () => {
      const result = await closeCashAction();
      setFeedback(result);
      router.refresh();
    });
  }

  return (
    <div>
      {feedback.error && <p className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{feedback.error}</p>}
      {feedback.success && (
        <p className="mb-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{feedback.success}</p>
      )}
      <button
        type="button"
        onClick={onClick}
        disabled={isPending}
        className="w-full rounded-xl bg-green-600 px-4 py-3 font-bold text-white hover:bg-green-700 disabled:opacity-50 sm:w-auto"
      >
        {isPending ? "Fechando..." : "Fechar caixa"}
      </button>
    </div>
  );
}
