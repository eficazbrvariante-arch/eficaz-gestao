"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CameraOff, Check, CircleCheck, ClipboardList, Clock, LayoutGrid, Reply, Store, Wrench, X } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { PdvNoticeReply } from "@/components/admin/pdv-notice-reply";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PDV_NOTICE_MAX_LENGTH } from "@/lib/validations/pdv-notice";
import type { PdvNoticesOverview, PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import type { RepairNoticeKind, RepairNoticeView } from "@/modules/repairs/repair-notices";
import { markPdvNoticeReadAction, replyPdvNoticeAction } from "./actions";
import { SectionTitle } from "./dashboard-ui";
import { useAutoRefresh } from "./use-auto-refresh";

const SMALL_BUTTON =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:opacity-50";

async function loadOverview(): Promise<PdvNoticesOverview | null> {
  // Sessão vencida redireciona para o login: melhor falhar que seguir o desvio.
  const response = await fetch("/api/pdv/avisos/administrador", { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Falha ao atualizar as mensagens");
  return (await response.json()) as PdvNoticesOverview;
}

const TAG = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold";

/** O mesmo amarelo do botão "Expositores" no menu fixo. */
const DISPLAY_YELLOW = "bg-[#ffdf00] text-[#0a0f0d]";

/** De qual expositor veio (na loja, o painel já diz) e se ainda falta responder. */
function NoticeTags({ notice }: { notice: PdvNoticeView }) {
  const pending = !notice.reply && !notice.read;
  const StateIcon = pending ? Clock : Check;
  return (
    <p className="mb-1.5 flex flex-wrap gap-1.5">
      {notice.origin === "DISPLAY" && (
        <span className={clsx(TAG, "min-w-0 border-transparent", DISPLAY_YELLOW)}>
          <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">Expositor: {notice.authorName}</span>
        </span>
      )}
      <span className={clsx(TAG, "border-border bg-surface", pending ? "text-warning" : "text-success")}>
        <StateIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {notice.reply ? "Respondida" : pending ? "Falta responder" : "Vista, sem resposta"}
      </span>
      {notice.cameraFailed && (
        <span className={clsx(TAG, "border-border bg-surface text-warning")}>
          <CameraOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          Sem foto: a câmera não abriu
        </span>
      )}
    </p>
  );
}

function Notice({ notice, onPhoto }: { notice: PdvNoticeView; onPhoto: () => void }) {
  return (
    <div className="flow-root min-w-0 flex-1">
      {notice.hasPhoto && (
        <button
          type="button"
          onClick={onPhoto}
          aria-label={`Ampliar a foto de quem mandou: ${notice.authorName}`}
          className="float-right mb-1 ml-3 overflow-hidden rounded-lg border border-border hover:border-border-active"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- rota protegida, só o Administrador vê */}
          <img src={`/api/pdv/avisos/${notice.id}/foto`} alt="" loading="lazy" className="h-16 w-16 object-cover" />
        </button>
      )}
      <NoticeTags notice={notice} />
      <p className="whitespace-pre-wrap break-words text-sm text-foreground">{notice.message}</p>
      <p className="mt-0.5 text-xs text-text-secondary">
        {notice.origin === "STORE" && (
          <>
            <span className="font-semibold text-foreground">{notice.authorName}</span> ·{" "}
          </>
        )}
        {notice.createdAt}
        {notice.sentByName && ` · login de ${notice.sentByName}`}
      </p>
      {notice.reply && <PdvNoticeReply reply={notice.reply} />}
    </div>
  );
}

/** Mesmas cores e ícones das colunas do painel de Assistência Técnica. */
const SERVICE_STYLE: Record<RepairNoticeKind, { label: string; icon: typeof Wrench; tag: string; box: string }> = {
  QUOTE: {
    label: "Serviço para orçamento",
    icon: ClipboardList,
    tag: "border-transparent bg-amber-400 text-amber-950",
    box: "border-amber-400/40 bg-amber-400/10",
  },
  TODO: {
    label: "Serviço a fazer",
    icon: Wrench,
    tag: "border-transparent bg-violet-700 text-white",
    box: "border-violet-400/40 bg-violet-500/10",
  },
  DONE: { label: "Serviço", icon: Wrench, tag: "border-border bg-surface text-foreground", box: "border-border" },
};

function ServiceNotice({ service }: { service: RepairNoticeView }) {
  const { label, icon: Icon, tag } = SERVICE_STYLE[service.kind];
  return (
    <>
      <p className="mb-1.5 flex flex-wrap gap-1.5">
        <span className={clsx(TAG, tag)}>
          <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {label}
        </span>
        <span className={clsx(TAG, "border-border bg-surface text-foreground")}>{service.statusLabel}</span>
        {service.warranty && <span className={clsx(TAG, "border-border bg-surface text-foreground")}>Garantia</span>}
      </p>
      <p className="break-words text-sm text-foreground">
        <span className="font-semibold">
          OS #{service.number} · {service.device}
        </span>
        {service.summary && <span className="line-clamp-2">{service.summary}</span>}
      </p>
      <p className="mt-0.5 text-xs text-text-secondary">
        {service.customerName && (
          <>
            <span className="font-semibold text-foreground">{service.customerName}</span> ·{" "}
          </>
        )}
        {service.createdAt}
      </p>
      <Link
        href={`/assistencia-tecnica/${service.id}`}
        aria-label={`Abrir OS ${service.number}`}
        className={clsx(SMALL_BUTTON, "mt-2")}
      >
        <Wrench aria-hidden="true" className="h-4 w-4 text-success" />
        Abrir OS
      </Link>
    </>
  );
}

/**
 * Mensagens dos PDVs em dois painéis: em cima as da loja, embaixo as dos
 * expositores, com a tarja amarela do menu. As OS da assistência entram junto
 * com as da loja. Aparece no Dashboard e no PDV do
 * Administrador. Atualiza sozinho, como o de pedidos.
 */
export function PdvNoticesCard({ initial, className }: { initial: PdvNoticesOverview; className?: string }) {
  const { data, offline, setData } = useAutoRefresh(initial, loadOverview);
  const [feedback, setFeedback] = useState<{ origin: PdvNoticeView["origin"]; ok: boolean; text: string } | null>(null);
  const [photoOf, setPhotoOf] = useState<PdvNoticeView | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  // Fica aqui, e não no campo, para a atualização automática não apagar o que está sendo escrito.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const markRead = ({ id, origin }: PdvNoticeView) =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const next = await markPdvNoticeReadAction(id);
        if (next) setData(next);
      } catch {
        setFeedback({ origin, ok: false, text: "Não foi possível marcar como visto. Tente de novo." });
      }
    });

  const sendReply = (notice: PdvNoticeView) =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await replyPdvNoticeAction({ noticeId: notice.id, reply: drafts[notice.id] ?? "" });
        if ("error" in result) {
          setFeedback({ origin: notice.origin, ok: false, text: result.error });
          return;
        }
        setData(result.overview);
        setReplyingId(null);
        setDrafts((current) => ({ ...current, [notice.id]: "" }));
        setFeedback({ origin: notice.origin, ok: true, text: `Resposta enviada para ${notice.authorName}.` });
      } catch {
        setFeedback({
          origin: notice.origin,
          ok: false,
          text: "Não foi possível enviar a resposta. O texto continua aqui, tente de novo.",
        });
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
            <button type="button" disabled={isPending} onClick={() => markRead(notice)} className={SMALL_BUTTON}>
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

  const panel = (origin: PdvNoticeView["origin"]) => {
    const fromDisplay = origin === "DISPLAY";
    const count = data.unreadByOrigin[origin];
    const unread = data.unread.filter((notice) => notice.origin === origin);
    const read = data.read.filter((notice) => notice.origin === origin);
    const message = feedback?.origin === origin ? feedback : null;
    const services = fromDisplay ? null : data.services;
    // Primeiro o que falta responder, depois os serviços da bancada, depois o histórico.
    const rows: ({ notice: PdvNoticeView } | { service: RepairNoticeView })[] = [
      ...unread.map((notice) => ({ notice })),
      ...(services?.open ?? []).map((service) => ({ service })),
      ...[
        ...read.map((notice) => ({ notice, at: notice.createdAtMs })),
        ...(services?.done ?? []).map((service) => ({ service, at: service.createdAtMs })),
      ].sort((a, b) => b.at - a.at),
    ];
    const suffix = count > 0 && ` (${count})`;
    return (
      <Card className={clsx("overflow-hidden", count > 0 && (fromDisplay ? "border-[#ffdf00]" : "border-sky-400/70"))}>
        {fromDisplay ? (
          <CardTitle className={clsx("-mx-5 -mt-5 flex items-center gap-2 px-5 py-3 text-base", DISPLAY_YELLOW)}>
            <LayoutGrid aria-hidden="true" className="h-5 w-5 shrink-0" />
            <span>Mensagens dos expositores{suffix}</span>
          </CardTitle>
        ) : (
          <SectionTitle icon={Store}>Mensagens do PDV Eficaz Gestão{suffix}</SectionTitle>
        )}
        {offline && (
          <p className="mb-2 text-xs font-semibold text-warning">Sem conexão. Dados das {data.updatedAt}</p>
        )}

        <p role="status" className={clsx("text-sm", message && "mb-2", message?.ok ? "text-success" : "text-danger")}>
          {message?.text}
        </p>

        {services && services.quoteCount + services.todoCount > 0 && (
          <Link
            href="/assistencia-tecnica"
            aria-label={`Abrir a Assistência Técnica: ${services.quoteCount} para orçamento, ${services.todoCount} a fazer`}
            className="mb-3 flex min-h-9 flex-wrap items-center gap-1.5"
          >
            {services.quoteCount > 0 && (
              <span className={clsx(TAG, SERVICE_STYLE.QUOTE.tag)}>
                <ClipboardList aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {services.quoteCount} para orçamento
              </span>
            )}
            {services.todoCount > 0 && (
              <span className={clsx(TAG, SERVICE_STYLE.TODO.tag)}>
                <Wrench aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {services.todoCount} a fazer
              </span>
            )}
            <span className="text-xs text-text-secondary underline">Ver na Assistência</span>
          </Link>
        )}

        {unread.length === 0 && (
          <p className="flex items-center gap-2 text-sm text-text-secondary">
            <CircleCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-success" />
            Nenhuma mensagem para responder.
          </p>
        )}

        {/* Histórico contínuo: o que está pendente em cima e, rolando, o que já foi resolvido. */}
        {rows.length > 0 && (
          <ul
            tabIndex={0}
            aria-label={fromDisplay ? "Mensagens dos expositores" : "Mensagens do PDV Eficaz Gestão"}
            className={clsx(
              "max-h-[28rem] space-y-2 overflow-y-auto [scrollbar-color:var(--border-active)_transparent] [scrollbar-width:thin]",
              unread.length === 0 && "mt-3"
            )}
          >
            {rows.map((row) =>
              "service" in row ? (
                <li
                  key={row.service.id}
                  className={clsx("rounded-lg border p-3", SERVICE_STYLE[row.service.kind].box)}
                >
                  <ServiceNotice service={row.service} />
                </li>
              ) : (
                <li
                  key={row.notice.id}
                  className={clsx(
                    "rounded-lg border p-3",
                    row.notice.read ? "border-border" : "border-sky-500/40 bg-sky-500/10"
                  )}
                >
                  <Notice notice={row.notice} onPhoto={() => setPhotoOf(row.notice)} />
                  {actions(row.notice)}
                </li>
              )
            )}
          </ul>
        )}
      </Card>
    );
  };

  return (
    <div className={clsx("flex min-w-0 flex-col gap-4", className)}>
      {panel("STORE")}
      {panel("DISPLAY")}
      <Dialog
        open={photoOf !== null}
        onClose={() => setPhotoOf(null)}
        title={`Mandou como: ${photoOf?.authorName ?? ""}`}
        description={photoOf?.createdAt}
        footer={
          <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 px-5" onClick={() => setPhotoOf(null)}>
            Fechar
          </Button>
        }
      >
        {photoOf && (
          // eslint-disable-next-line @next/next/no-img-element -- rota protegida, só o Administrador vê
          <img
            src={`/api/pdv/avisos/${photoOf.id}/foto`}
            alt={`Foto de quem mandou o aviso como ${photoOf.authorName}`}
            className="aspect-square w-full rounded-lg object-cover"
          />
        )}
      </Dialog>
    </div>
  );
}
