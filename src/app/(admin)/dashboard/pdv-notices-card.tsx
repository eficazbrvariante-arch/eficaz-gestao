"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  CameraOff,
  Check,
  CircleCheck,
  ClipboardList,
  Clock,
  LayoutGrid,
  MessagesSquare,
  Pencil,
  Reply,
  Store,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { clsx } from "@/lib/clsx";
import { PdvNoticeReply } from "@/components/admin/pdv-notice-reply";
import { MotoboyIcon } from "@/components/icons/motoboy-icon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PDV_NOTICE_MAX_LENGTH } from "@/lib/validations/pdv-notice";
import type { PdvNoticesOverview, PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import type { RepairNoticeKind, RepairNoticeView } from "@/modules/repairs/repair-notices";
import {
  deletePdvNoticeReplyAction,
  editPdvNoticeReplyAction,
  markPdvNoticeReadAction,
  replyPdvNoticeAction,
} from "./actions";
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

/** Filtros no topo, como as etiquetas do WhatsApp. Cada um acende na cor do menu. */
type Filter = "ALL" | "STORE" | "REPAIR" | "DISPLAY" | "MOBILE";
const FILTERS: { value: Filter; label: string; icon: typeof Store; on: string; empty: string }[] = [
  { value: "ALL", label: "Todas", icon: MessagesSquare, on: "border-transparent bg-brand text-[#0a0f0d]", empty: "Nenhuma mensagem ainda." },
  { value: "STORE", label: "PDV Eficaz", icon: Store, on: "border-transparent bg-brand text-[#0a0f0d]", empty: "Nenhuma mensagem do PDV ainda." },
  {
    value: "REPAIR",
    label: "Assistência Técnica",
    icon: Wrench,
    on: "border-[#5b84d6] bg-[#002776] text-white",
    empty: "Nenhuma ordem de serviço ainda.",
  },
  {
    value: "DISPLAY",
    label: "Expositores",
    icon: LayoutGrid,
    on: clsx("border-transparent", DISPLAY_YELLOW),
    empty: "Nenhuma mensagem dos expositores ainda.",
  },
  {
    value: "MOBILE",
    label: "Motoboys",
    icon: MotoboyIcon,
    on: "border-transparent bg-brand text-[#0a0f0d]",
    empty: "Nenhuma mensagem dos motoboys ainda.",
  },
];

/** O que cada quadro mostra: um só com tudo (PDV) ou um por canal (Dashboard). */
type Board = { title: string; icon: typeof Store; filters: Filter[] };
const ALL_IN_ONE: Board = {
  title: "Mensagens",
  icon: MessagesSquare,
  filters: ["ALL", "STORE", "REPAIR", "DISPLAY", "MOBILE"],
};
const BOARDS: Board[] = [
  { title: "PDV Eficaz", icon: Store, filters: ["ALL", "STORE", "REPAIR"] },
  { title: "Expositores", icon: LayoutGrid, filters: ["DISPLAY"] },
  { title: "Motoboys", icon: MotoboyIcon, filters: ["MOBILE"] },
];

/** De onde veio e se ainda falta responder. */
function NoticeTags({ notice }: { notice: PdvNoticeView }) {
  const pending = !notice.reply && !notice.read;
  const StateIcon = pending ? Clock : Check;
  return (
    <p className="mb-1.5 flex flex-wrap gap-1.5">
      {notice.origin === "DISPLAY" ? (
        <span className={clsx(TAG, "min-w-0 border-transparent", DISPLAY_YELLOW)}>
          <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">Expositor: {notice.authorName}</span>
        </span>
      ) : notice.origin === "MOBILE" ? (
        <span className={clsx(TAG, "min-w-0 border-transparent bg-brand text-[#0a0f0d]")}>
          <MotoboyIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">Motoboy: {notice.authorName}</span>
        </span>
      ) : (
        <span className={clsx(TAG, "border-border bg-surface text-foreground")}>
          <Store aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          PDV Eficaz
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

/** No PDV do Administrador: tudo num quadro só, com os filtros no topo. Atualiza sozinho. */
export function PdvNoticesCard({ initial, className }: { initial: PdvNoticesOverview; className?: string }) {
  const refresh = useAutoRefresh(initial, loadOverview);
  return <NoticesBoard board={ALL_IN_ONE} {...refresh} className={className} />;
}

/** No Dashboard: um quadro para cada canal, com uma atualização só para os três. */
export function PdvNoticesBoards({ initial }: { initial: PdvNoticesOverview }) {
  const refresh = useAutoRefresh(initial, loadOverview);
  return BOARDS.map((board) => <NoticesBoard key={board.title} board={board} {...refresh} />);
}

function NoticesBoard({
  board,
  data,
  offline,
  setData,
  className,
}: {
  board: Board;
  data: PdvNoticesOverview;
  offline: boolean;
  setData: (next: PdvNoticesOverview) => void;
  className?: string;
}) {
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [photoOf, setPhotoOf] = useState<PdvNoticeView | null>(null);
  const [filter, setFilter] = useState<Filter>(board.filters[0]);
  const [deleting, setDeleting] = useState<PdvNoticeView | null>(null);
  // Aviso com o campo de texto aberto: para responder ou para editar a resposta.
  const [replyingId, setReplyingId] = useState<string | null>(null);
  // Fica aqui, e não no campo, para a atualização automática não apagar o que está sendo escrito.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const markRead = ({ id }: PdvNoticeView) =>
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
        const save = notice.reply ? editPdvNoticeReplyAction : replyPdvNoticeAction;
        const result = await save({ noticeId: notice.id, reply: drafts[notice.id] ?? "" });
        if ("error" in result) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        setData(result.overview);
        setReplyingId(null);
        setDrafts((current) => ({ ...current, [notice.id]: "" }));
        setFeedback({
          ok: true,
          text: notice.reply ? `Resposta para ${notice.authorName} corrigida.` : `Resposta enviada para ${notice.authorName}.`,
        });
      } catch {
        setFeedback({ ok: false, text: "Não foi possível enviar a resposta. O texto continua aqui, tente de novo." });
      }
    });

  const deleteReply = (notice: PdvNoticeView) =>
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await deletePdvNoticeReplyAction(notice.id);
        if ("error" in result) {
          setFeedback({ ok: false, text: result.error });
        } else {
          setData(result.overview);
          setReplyingId((current) => (current === notice.id ? null : current));
          setDrafts((current) => ({ ...current, [notice.id]: "" }));
          setFeedback({ ok: true, text: `Resposta para ${notice.authorName} excluída.` });
        }
      } catch {
        setFeedback({ ok: false, text: "Não foi possível excluir a resposta. Tente de novo." });
      }
      setDeleting(null);
    });

  const actions = (notice: PdvNoticeView) => {
    const open = replyingId === notice.id;
    const draft = drafts[notice.id] ?? "";
    const editing = notice.reply !== null;
    const OpenIcon = open ? X : editing ? Pencil : Reply;
    const openLabel = open ? "Fechar" : editing ? "Editar resposta" : "Responder";
    return (
      <>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${openLabel}: aviso de ${notice.authorName}`}
            disabled={isPending}
            onClick={() => {
              setReplyingId(open ? null : notice.id);
              if (!open && notice.reply) {
                const { text } = notice.reply;
                setDrafts((current) => ({ ...current, [notice.id]: text }));
              }
            }}
            className={SMALL_BUTTON}
          >
            <OpenIcon aria-hidden="true" className={clsx("h-4 w-4", !open && "text-success")} />
            {openLabel}
          </button>
          {editing && (
            <button
              type="button"
              aria-label={`Excluir resposta: aviso de ${notice.authorName}`}
              disabled={isPending}
              onClick={() => setDeleting(notice)}
              className={SMALL_BUTTON}
            >
              <Trash2 aria-hidden="true" className="h-4 w-4 text-danger" />
              Excluir resposta
            </button>
          )}
          {!notice.read && (
            <button type="button" disabled={isPending} onClick={() => markRead(notice)} className={SMALL_BUTTON}>
              <Check aria-hidden="true" className="h-4 w-4 text-success" />
              Marcar como visto
            </button>
          )}
        </div>
        {open && (
          <form
            className="mt-3 space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              sendReply(notice);
            }}
          >
            <Label htmlFor={`resposta-${notice.id}`}>
              {editing ? "Corrigir a resposta" : "Resposta"} para {notice.authorName}
            </Label>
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
              disabled={isPending || draft.trim().length < 2 || draft.trim() === notice.reply?.text}
            >
              {isPending ? "Salvando..." : editing ? "Salvar resposta" : "Enviar resposta"}
            </Button>
          </form>
        )}
      </>
    );
  };

  const { services, unreadByOrigin } = data;
  const counts: Record<Filter, number> = {
    ALL: board.filters.reduce((sum, value) => sum + (value in unreadByOrigin ? unreadByOrigin[value as PdvNoticeView["origin"]] : 0), 0),
    STORE: unreadByOrigin.STORE,
    REPAIR: services.quoteCount + services.todoCount,
    DISPLAY: unreadByOrigin.DISPLAY,
    MOBILE: unreadByOrigin.MOBILE,
  };
  const tabs = FILTERS.filter((item) => board.filters.includes(item.value));
  const BoardIcon = board.icon;
  const showServices = filter === "ALL" || filter === "REPAIR";
  const byFilter = (notice: PdvNoticeView) => (filter === "ALL" ? board.filters.includes(notice.origin) : notice.origin === filter);
  const unread = data.unread.filter(byFilter);
  // Primeiro o que falta responder, depois os serviços da bancada, depois o histórico.
  const rows: ({ notice: PdvNoticeView } | { service: RepairNoticeView })[] = [
    ...unread.sort((a, b) => b.createdAtMs - a.createdAtMs).map((notice) => ({ notice })),
    ...(showServices ? services.open : []).map((service) => ({ service })),
    ...[
      ...data.read.filter(byFilter).map((notice) => ({ notice, at: notice.createdAtMs })),
      ...(showServices ? services.done : []).map((service) => ({ service, at: service.createdAtMs })),
    ].sort((a, b) => b.at - a.at),
  ];
  const active = FILTERS.find((item) => item.value === filter) ?? FILTERS[0];

  return (
    <div className={clsx("flex min-w-0 flex-col gap-4", className)}>
      <Card className={clsx("overflow-hidden", (tabs.length > 1 ? counts.ALL : counts[filter]) > 0 && "border-sky-400/70")}>
        <SectionTitle icon={BoardIcon}>
          {board.title}
          {tabs.length === 1 && counts[filter] > 0 && ` (${counts[filter]} para responder)`}
        </SectionTitle>
        {offline && (
          <p className="mb-2 text-xs font-semibold text-warning">Sem conexão. Dados das {data.updatedAt}</p>
        )}

        {tabs.length > 1 && (
        <div role="group" aria-label="Tipo de mensagem" className="mb-3 flex flex-wrap gap-2">
          {tabs.map(({ value, label, icon: Icon, on }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={clsx(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold",
                filter === value ? on : "border-border bg-surface text-foreground hover:bg-surface-hover"
              )}
            >
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
              {label}
              {counts[value] > 0 && (
                <span className="tabular-nums">
                  {counts[value]}
                  <span className="sr-only">{value === "REPAIR" ? " serviços em aberto" : " para responder"}</span>
                </span>
              )}
            </button>
          ))}
        </div>
        )}

        <p role="status" className={clsx("text-sm", feedback && "mb-2", feedback?.ok ? "text-success" : "text-danger")}>
          {feedback?.text}
        </p>

        {filter === "REPAIR" && counts.REPAIR > 0 && (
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

        {filter !== "REPAIR" && unread.length === 0 && rows.length > 0 && (
          <p className="flex items-center gap-2 text-sm text-text-secondary">
            <CircleCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-success" />
            Nenhuma mensagem para responder.
          </p>
        )}
        {rows.length === 0 && <p className="mt-2 text-sm text-text-secondary">{active.empty}</p>}

        {/* Histórico contínuo: o que está pendente em cima e, rolando, o que já foi resolvido. */}
        {rows.length > 0 && (
          <ul
            // Trocar de filtro começa do topo da lista.
            key={filter}
            tabIndex={0}
            aria-label={`Mensagens: ${active.label}`}
            className={clsx(
              "max-h-[36rem] space-y-2 overflow-y-auto [scrollbar-color:var(--border-active)_transparent] [scrollbar-width:thin]",
              filter !== "REPAIR" && unread.length === 0 && "mt-3"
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
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Excluir esta resposta?"
        description={`${deleting?.authorName ?? ""} deixa de ver a resposta. A mensagem recebida continua aqui.`}
        footer={
          <>
            <Button type="button" variant="secondary" fullWidth={false} className="min-h-11 px-5" onClick={() => setDeleting(null)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="danger"
              fullWidth={false}
              className="min-h-11 px-5"
              disabled={isPending}
              onClick={() => deleting && deleteReply(deleting)}
            >
              {isPending ? "Excluindo..." : "Excluir resposta"}
            </Button>
          </>
        }
      >
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{deleting?.reply?.text}</p>
      </Dialog>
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
