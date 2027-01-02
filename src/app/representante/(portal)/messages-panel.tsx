"use client";

import { useState, useTransition } from "react";
import { CornerDownRight, MessageCircle } from "lucide-react";
import { useAutoRefresh } from "@/app/(admin)/dashboard/use-auto-refresh";
import { clsx } from "@/lib/clsx";
import { PDV_NOTICE_MAX_LENGTH } from "@/lib/validations/pdv-notice";
import type { PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import { sendResellerNoticeAction } from "../actions";
import { PortalCard } from "../portal-shell";

async function loadNotices(): Promise<PdvNoticeView[] | null> {
  const response = await fetch("/representante/mensagens", { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Falha ao atualizar as mensagens");
  return ((await response.json()) as { notices: PdvNoticeView[] }).notices;
}

/**
 * Conversa deste PDV com a Eficaz BR. Nunca pega o foco sozinha: a leitura do
 * código de barras continua caindo na busca de produto.
 */
export function MessagesPanel({
  initialNotices,
  dark = false,
}: {
  initialNotices: PdvNoticeView[];
  /** Telas do motoboy: fundo preto, uma coluna. */
  dark?: boolean;
}) {
  const { data: notices, offline, setData: setNotices } = useAutoRefresh(initialNotices, loadNotices);
  const [message, setMessage] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await sendResellerNoticeAction({ message });
        if ("error" in result) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        setNotices(result.notices);
        setMessage("");
        setFeedback({ ok: true, text: "Mensagem enviada." });
      } catch {
        setFeedback({ ok: false, text: "Não foi possível enviar. Confira a internet e tente de novo." });
      }
    });

  const ink = dark ? "text-foreground" : "text-neutral-900";
  const soft = dark ? "text-text-secondary" : "text-neutral-600";
  const body = (
        <div className={clsx("grid grid-cols-1 gap-6", !dark && "lg:grid-cols-2")}>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <label htmlFor="mensagem-texto" className={clsx("block text-sm font-medium", ink)}>
              Escreva sua mensagem
            </label>
            <textarea
              id="mensagem-texto"
              rows={3}
              maxLength={PDV_NOTICE_MAX_LENGTH}
              value={message}
              disabled={isPending}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Ex.: acabou o cabo Tipo-C"
              className={clsx(
                "w-full rounded-xl border px-3 py-2 text-base focus:outline-none focus:ring-2",
                dark
                  ? "border-border bg-surface text-foreground placeholder:text-text-secondary focus:border-brand focus:ring-brand/30"
                  : "border-neutral-300 bg-white text-neutral-900 placeholder:text-neutral-500 focus:border-green-600 focus:ring-green-600/20"
              )}
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={isPending || message.trim().length < 3}
                className={clsx(
                  "rounded-xl px-6 font-semibold disabled:opacity-50",
                  dark
                    ? "min-h-14 w-full bg-brand text-lg text-brand-contrast hover:bg-brand-hover"
                    : "min-h-11 bg-green-700 text-white hover:bg-green-800"
                )}
              >
                {isPending ? "Enviando..." : "Enviar mensagem"}
              </button>
              <p role="status" className={clsx(
                  "text-sm",
                  dark
                    ? feedback?.ok ? "text-success" : "text-danger"
                    : feedback?.ok ? "text-green-700" : "text-red-700"
                )}>
                {feedback?.text}
              </p>
            </div>
          </form>

          <div className="min-w-0">
            <h3 className={clsx("mb-2 text-sm font-semibold", ink)}>Suas mensagens e respostas</h3>
            {offline && (
              <p className={clsx("mb-2 text-xs font-semibold", dark ? "text-warning" : "text-amber-800")}>
                Sem conexão. Novas respostas podem demorar a aparecer.
              </p>
            )}
            {notices.length === 0 ? (
              <p className={clsx("text-sm", soft)}>Nenhuma mensagem enviada ainda.</p>
            ) : (
              <ul className={clsx("divide-y", dark ? "divide-border" : "max-h-96 divide-neutral-200 overflow-y-auto pr-1")}>
                {notices.map((notice) => (
                  <li key={notice.id} className="py-3 first:pt-0">
                    <p className={clsx("whitespace-pre-wrap break-words text-sm", ink)}>{notice.message}</p>
                    <p className={clsx("mt-0.5 text-xs", soft)}>
                      {notice.createdAt} ·{" "}
                      <span className={notice.read ? clsx("font-semibold", dark ? "text-success" : "text-green-700") : undefined}>
                        {notice.reply ? "Respondida" : notice.read ? "Vista" : "Ainda não vista"}
                      </span>
                    </p>
                    {notice.reply && (
                      <div className={clsx("mt-2 flex gap-2 rounded-xl border p-3", dark ? "border-brand/50 bg-brand/10" : "border-green-300 bg-green-50")}>
                        <CornerDownRight aria-hidden="true" className={clsx("mt-0.5 h-4 w-4 shrink-0", dark ? "text-brand" : "text-green-700")} />
                        <div className="min-w-0">
                          <p className={clsx("whitespace-pre-wrap break-words text-sm", ink)}>{notice.reply.text}</p>
                          <p className={clsx("mt-0.5 text-xs", soft)}>
                            Resposta da Eficaz BR ({notice.reply.byName}) · {notice.reply.at}
                          </p>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
  );
  if (dark) return body;
  return (
    <div id="mensagens" className="mt-6 scroll-mt-20 print:hidden">
      <PortalCard title="Mensagens para a Eficaz BR" icon={<MessageCircle aria-hidden="true" className="h-5 w-5" />}>
        {body}
      </PortalCard>
    </div>
  );
}
