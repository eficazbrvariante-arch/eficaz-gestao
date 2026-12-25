import { CornerDownRight } from "lucide-react";
import type { PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";

/** Resposta do administrador, igual no Dashboard e no PDV. */
export function PdvNoticeReply({ reply }: { reply: NonNullable<PdvNoticeView["reply"]> }) {
  return (
    <div className="mt-2 flex gap-2 rounded-lg border border-success/40 bg-success/10 p-2.5">
      <CornerDownRight aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success" />
      <div className="min-w-0">
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{reply.text}</p>
        <p className="mt-0.5 text-xs text-text-secondary">
          Respondido por <span className="font-semibold text-foreground">{reply.byName}</span> · {reply.at}
        </p>
      </div>
    </div>
  );
}
