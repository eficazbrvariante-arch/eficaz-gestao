"use client";

import { useState, useTransition } from "react";
import { Check, CircleCheck, Megaphone, Reply, X } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { PdvNoticeReply } from "@/components/admin/pdv-notice-reply";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PDV_NOTICE_MAX_LENGTH } from "@/lib/validations/pdv-notice";
import type { PdvNoticesOverview, PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import { markPdvNoticeReadAction, refreshPdvNoticesAction, replyPdvNoticeAction } from "./actions";
import { SectionTitle } from "./dashboard-ui";
import { useAutoRefresh } from "./use-auto-refresh";

const SMALL_BUTTON =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:opacity-50";

function Notice({ notice }: { notice: PdvNoticeView }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="whitespace-pre-wrap break-words text-sm text-foreground">{notice.message}</p>
      <p className="mt-0.5 text-xs text-text-secondary">
        <span className="font-semibold text-foreground">{notice.authorName}</span> · {notice.createdAt}
        {notice.sentByName && ` · login de ${notice.sentByName}`}
      </p>
      {notice.reply && <PdvNoticeReply reply={notice.reply} />}
    </div>
  );
}

/** Recados que os colaboradores escrevem no PDV. Atualiza sozinho, como o de pedidos. */
export function PdvNoticesCard({ initial }: { initial: PdvNoticesOverview }) {
  const { data, offline, setData } = useAutoRefresh(initial, refreshPdvNoticesAction);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  // Fica aqui, e não no campo, para a atualização automática não apagar o que está sendo escrito.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const markRead = (id: string) =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const next = await markPdvNoticeReadAction(id);
        if (next) setData(next);
      } catch {
        setFeedback({ ok: false, text: "Não foi possível marcar como visto. Tente de novo." });
      }
    });

  const sendReply = (notice: PdvNoticeView) =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await replyPdvNoticeAction({ noticeId: notice.id, reply: drafts[notice.id] ?? "" });
        if ("error" in result) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        setData(result.overview);
        setReplyingId(null);
        setDrafts((current) => ({ ...current, [notice.id]: "" }));
        setFeedback({ ok: true, text: `Resposta enviada para ${notice.authorName}.` });
      } catch {
        setFeedback({ ok: false, text: "Não foi possível enviar a resposta. O texto continua aqui, tente de novo." });
      }
    });

  const actions = (notice: PdvNoticeView) => {
    const open = replyingId === notice.id;
    const draft = drafts[notice.id] ?? "";
    if (notice.reply && notice.read) return null;
    return (
      <>
        <div className="mt-2 flex flex-wrap gap-2">
          {!notice.reply && (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Fechar resposta" : "Responder"}: aviso de ${notice.authorName}`}
              disabled={isPending}
              onClick={() => setReplyingId(open ? null : notice.id)}
              className={SMALL_BUTTON}
            >
              {open ? (
                <X aria-hidden="true" className="h-4 w-4" />
              ) : (
                <Reply aria-hidden="true" className="h-4 w-4 text-success" />
              )}
              {open ? "Fechar resposta" : "Responder"}
            </button>
          )}
          {!notice.read && (
            <button type="button" disabled={isPending} onClick={() => markRead(notice.id)} className={SMALL_BUTTON}>
              <Check aria-hidden="true" className="h-4 w-4 text-success" />
              Marcar como visto
            </button>
          )}
        </div>
        {open && !notice.reply && (
          <form
            className="mt-3 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              sendReply(notice);
            }}
          >
            <Label htmlFor={`resposta-${notice.id}`}>Resposta para {notice.authorName}</Label>
            <Textarea
              id={`resposta-${notice.id}`}
              autoFocus
              rows={2}
              maxLength={PDV_NOTICE_MAX_LENGTH}
              value={draft}
              disabled={isPending}
              onChange={(event) => setDrafts((current) => ({ ...current, [notice.id]: event.target.value }))}
            />
            <Button
              type="submit"
              variant="brand"
              fullWidth={false}
              className="min-h-11 px-5"
              disabled={isPending || draft.trim().length < 2}
            >
              {isPending ? "Enviando..." : "Enviar resposta"}
            </Button>
          </form>
        )}
      </>
    );
  };

  return (
    <Card className={clsx(data.unreadCount > 0 && "border-sky-400/70")}>
      <div className="flex items-start justify-between gap-3">
        <SectionTitle icon={Megaphone}>
          Avisos do PDV{data.unreadCount > 0 && ` (${data.unreadCount})`}
        </SectionTitle>
        {offline && <p className="shrink-0 text-xs font-semibold text-warning">Sem conexão. Dados das {data.updatedAt}</p>}
      </div>

      <p
        role="status"
        className={clsx("text-sm", feedback && "mb-2", feedback?.ok ? "text-success" : "text-danger")}
      >
        {feedback?.text}
      </p>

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
              {actions(notice)}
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
                {actions(notice)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
