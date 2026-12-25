"use client";

import { useState, useTransition } from "react";
import { Check, CircleCheck, Megaphone } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { Card } from "@/components/ui/card";
import type { PdvNoticesOverview, PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import { markPdvNoticeReadAction, refreshPdvNoticesAction } from "./actions";
import { SectionTitle } from "./dashboard-ui";
import { useAutoRefresh } from "./use-auto-refresh";

function Notice({ notice }: { notice: PdvNoticeView }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="whitespace-pre-wrap break-words text-sm text-foreground">{notice.message}</p>
      <p className="mt-0.5 text-xs text-text-secondary">
        <span className="font-semibold text-foreground">{notice.authorName}</span> · {notice.createdAt}
        {notice.sentByName && ` · login de ${notice.sentByName}`}
      </p>
    </div>
  );
}

/** Recados que os colaboradores escrevem no PDV. Atualiza sozinho, como o de pedidos. */
export function PdvNoticesCard({ initial }: { initial: PdvNoticesOverview }) {
  const { data, offline, setData } = useAutoRefresh(initial, refreshPdvNoticesAction);
  const [failed, setFailed] = useState(false);
  const [isPending, startTransition] = useTransition();

  const markRead = (id: string) =>
    startTransition(async () => {
      setFailed(false);
      try {
        const next = await markPdvNoticeReadAction(id);
        if (next) setData(next);
      } catch {
        setFailed(true);
      }
    });

  return (
    <Card className={clsx(data.unreadCount > 0 && "border-sky-400/70")}>
      <div className="flex items-start justify-between gap-3">
        <SectionTitle icon={Megaphone}>
          Avisos do PDV{data.unreadCount > 0 && ` (${data.unreadCount})`}
        </SectionTitle>
        {offline && <p className="shrink-0 text-xs font-semibold text-warning">Sem conexão. Dados das {data.updatedAt}</p>}
      </div>

      {failed && (
        <p role="alert" className="mb-2 text-sm text-danger">
          Não foi possível marcar como visto. Tente de novo.
        </p>
      )}

      {data.unread.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-text-secondary">
          <CircleCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-success" />
          Nenhum aviso novo da equipe.
        </p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto [scrollbar-color:var(--border-active)_transparent] [scrollbar-width:thin]">
          {data.unread.map((notice) => (
            <li key={notice.id} className="rounded-lg border border-sky-500/40 bg-sky-500/10 p-3">
              <Notice notice={notice} />
              <button
                type="button"
                disabled={isPending}
                onClick={() => markRead(notice.id)}
                className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:opacity-50"
              >
                <Check aria-hidden="true" className="h-4 w-4 text-success" />
                Marcar como visto
              </button>
            </li>
          ))}
        </ul>
      )}

      {data.read.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer py-1 text-sm text-text-secondary">Últimos avisos já vistos</summary>
          <ul className="mt-1 max-h-60 divide-y divide-border overflow-y-auto [scrollbar-color:var(--border-active)_transparent] [scrollbar-width:thin]">
            {data.read.map((notice) => (
              <li key={notice.id} className="py-2">
                <Notice notice={notice} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
