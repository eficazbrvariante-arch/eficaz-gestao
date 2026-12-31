"use client";

import { useState, useTransition } from "react";
import { Undo2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import type { UndoTarget } from "@/modules/displays/display-undo";
import { undoDisplayActivityAction } from "../actions";

export function UndoButton({ displayId, target, confirm, label }: { displayId: string; target: UndoTarget; confirm: string; label: string }) {
  const showToast = useToast();
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function undo() {
    if (!window.confirm(confirm)) return;
    startTransition(async () => {
      const result = await undoDisplayActivityAction(displayId, target);
      setError(result.error);
      if (result.success) showToast(result.success);
    });
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={undo}
        disabled={isPending}
        aria-label={`Desfazer: ${label}`}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover disabled:opacity-50"
      >
        <Undo2 aria-hidden="true" className="h-4 w-4" />
        {isPending ? "Desfazendo..." : "Desfazer"}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
