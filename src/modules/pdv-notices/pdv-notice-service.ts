import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import { getRepairNotices, type RepairNoticesOverview } from "@/modules/repairs/repair-notices";
import type { PdvNoticeInput, PdvNoticeReplyInput } from "@/lib/validations/pdv-notice";

/** Quantos o PDV mostra: é um lembrete do que já foi avisado, não o histórico. */
const PDV_LIST_LIMIT = 5;
/** Resposta a um aviso mais antigo que esses 5 ainda aparece no PDV por este tempo. */
const RECENT_REPLY_MS = 48 * 60 * 60 * 1000;
/** No PDV do expositor a lista é o histórico da conversa dele. */
const RESELLER_LIST_LIMIT = 30;
const UNREAD_LIMIT = 30;
/** Histórico contínuo de cada painel do Administrador; o limite só protege a tela. */
const READ_LIMIT = 200;

/** Loja, expositor (representante) ou motoboy. */
export type PdvNoticeOrigin = "STORE" | "DISPLAY" | "MOBILE";

export type PdvNoticeView = {
  id: string;
  /** De onde veio. Nos de expositor e motoboy, `authorName` é o nome dele. */
  origin: PdvNoticeOrigin;
  message: string;
  authorName: string;
  /** Só quando o login aberto era de outra pessoa. */
  sentByName: string | null;
  createdAt: string;
  /** Para misturar com as OS na ordem certa. */
  createdAtMs: number;
  read: boolean;
  /** Foto de quem mandou, em `/api/pdv/avisos/[id]/foto` (só o Administrador abre). */
  hasPhoto: boolean;
  cameraFailed: boolean;
  reply: { text: string; byName: string; at: string } | null;
};

export type PdvNoticesOverview = {
  updatedAt: string;
  unreadCount: number;
  /** Quantas faltam em cada painel: loja, expositores e motoboys. */
  unreadByOrigin: Record<PdvNoticeView["origin"], number>;
  unread: PdvNoticeView[];
  read: PdvNoticeView[];
  /** OS da assistência, mostradas junto com as mensagens da loja. */
  services: RepairNoticesOverview;
};

type NoticeRow = {
  id: string;
  resellerId: string | null;
  message: string;
  authorId: string;
  authorName: string;
  sentById: string;
  sentByName: string;
  createdAt: Date;
  readAt: Date | null;
  reply: string | null;
  repliedAt: Date | null;
  repliedByName: string | null;
  cameraFailed: boolean;
  photo: { noticeId: string } | null;
};

/** Só se tem foto, nunca a imagem. */
const WITH_PHOTO_FLAG = { photo: { select: { noticeId: true } } } as const;

const toView = (row: NoticeRow, origin: PdvNoticeOrigin): PdvNoticeView => ({
  id: row.id,
  origin,
  message: row.message,
  authorName: row.authorName,
  sentByName: row.sentById === row.authorId ? null : row.sentByName,
  createdAt: formatDateTime(row.createdAt),
  createdAtMs: row.createdAt.getTime(),
  read: row.readAt !== null,
  hasPhoto: row.photo !== null,
  cameraFailed: row.cameraFailed,
  reply:
    row.reply && row.repliedAt
      ? { text: row.reply, byName: row.repliedByName ?? "Administrador", at: formatDateTime(row.repliedAt) }
      : null,
});

/** Avisos do PDV da loja. As mensagens dos expositores nunca aparecem aqui. */
export async function listRecentPdvNotices(tenantId: string, now = new Date()): Promise<PdvNoticeView[]> {
  const [latest, replied] = await Promise.all([
    prisma.pdvNotice.findMany({
      include: WITH_PHOTO_FLAG,
      where: { tenantId, resellerId: null },
      orderBy: { createdAt: "desc" },
      take: PDV_LIST_LIMIT,
    }),
    prisma.pdvNotice.findMany({
      include: WITH_PHOTO_FLAG,
      where: { tenantId, resellerId: null, repliedAt: { gte: new Date(now.getTime() - RECENT_REPLY_MS) } },
      orderBy: { repliedAt: "desc" },
      take: PDV_LIST_LIMIT,
    }),
  ]);
  const latestIds = new Set(latest.map((row) => row.id));
  return [...latest, ...replied.filter((row) => !latestIds.has(row.id))]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((row) => toView(row, "STORE"));
}

export async function createPdvNotice(
  tenantId: string,
  sentBy: { id: string; name: string },
  input: Pick<PdvNoticeInput, "authorId" | "message">,
  photo: Uint8Array<ArrayBuffer> | null = null
): Promise<{ ok: true; notice: { id: string; authorName: string; message: string } } | { ok: false; error: string }> {
  const author = await prisma.user.findFirst({
    where: { id: input.authorId, tenantId, active: true },
    select: { id: true, name: true },
  });
  if (!author) return { ok: false, error: "Colaborador não encontrado. Escolha o nome de novo." };

  const notice = await prisma.pdvNotice.create({
    data: {
      tenantId,
      message: input.message,
      authorId: author.id,
      authorName: author.name,
      sentById: sentBy.id,
      sentByName: sentBy.name,
      cameraFailed: photo === null,
      ...(photo && { photo: { create: { photo } } }),
    },
    select: { id: true, authorName: true, message: true },
  });
  return { ok: true, notice };
}

/** Conversa de um único expositor ou motoboy com a loja: ninguém vê a do outro. */
export async function listResellerPdvNotices(
  tenantId: string,
  resellerId: string,
  channel: "DISPLAY" | "MOBILE" = "DISPLAY"
): Promise<PdvNoticeView[]> {
  const rows = await prisma.pdvNotice.findMany({
    include: WITH_PHOTO_FLAG,
    where: { tenantId, resellerId },
    orderBy: { createdAt: "desc" },
    take: RESELLER_LIST_LIMIT,
  });
  return rows.map((row) => toView(row, channel));
}

/** `reseller` vem sempre da sessão do portal, nunca do que o navegador mandou. */
export async function createResellerPdvNotice(
  reseller: { tenantId: string; resellerId: string; name: string },
  message: string
) {
  return prisma.pdvNotice.create({
    data: {
      tenantId: reseller.tenantId,
      resellerId: reseller.resellerId,
      message,
      authorId: reseller.resellerId,
      authorName: reseller.name,
      sentById: reseller.resellerId,
      sentByName: reseller.name,
    },
    select: { id: true, authorName: true, message: true },
  });
}

/** Todas as conversas (loja, expositores e motoboys), só para o Administrador. */
export async function getPdvNoticesOverview(tenantId: string, now = new Date()): Promise<PdvNoticesOverview> {
  // Cada origem com o próprio limite: muita mensagem de um lado não some com as do outro.
  const mobileIds = (
    await prisma.reseller.findMany({ where: { tenantId, channel: "MOBILE" }, select: { id: true } })
  ).map(({ id }) => id);
  const load = async (origin: PdvNoticeOrigin, resellerId: null | { in: string[] } | { not: null; notIn: string[] }) => {
    const [count, unread, read] = await Promise.all([
      prisma.pdvNotice.count({ where: { tenantId, resellerId, readAt: null } }),
      prisma.pdvNotice.findMany({
        include: WITH_PHOTO_FLAG,
        where: { tenantId, resellerId, readAt: null },
        orderBy: { createdAt: "desc" },
        take: UNREAD_LIMIT,
      }),
      prisma.pdvNotice.findMany({
        include: WITH_PHOTO_FLAG,
        where: { tenantId, resellerId, readAt: { not: null } },
        orderBy: { createdAt: "desc" },
        take: READ_LIMIT,
      }),
    ]);
    const view = (row: NoticeRow) => toView(row, origin);
    return { count, unread: unread.map(view), read: read.map(view) };
  };
  const [store, display, mobile, services] = await Promise.all([
    load("STORE", null),
    load("DISPLAY", { not: null, notIn: mobileIds }),
    load("MOBILE", { in: mobileIds }),
    getRepairNotices(tenantId),
  ]);
  return {
    updatedAt: formatDateTime(now).slice(-5),
    unreadCount: store.count + display.count + mobile.count,
    unreadByOrigin: { STORE: store.count, DISPLAY: display.count, MOBILE: mobile.count },
    unread: [...store.unread, ...display.unread, ...mobile.unread],
    read: [...store.read, ...display.read, ...mobile.read],
    services,
  };
}

/** Só tira o destaque: o aviso continua registrado. */
export async function markPdvNoticeRead(tenantId: string, noticeId: string, readByName: string) {
  await prisma.pdvNotice.updateMany({
    where: { id: noticeId, tenantId, readAt: null },
    data: { readAt: new Date(), readByName },
  });
}

/** Responder também tira o destaque. Não troca uma resposta que já existe. */
export async function replyToPdvNotice(
  tenantId: string,
  repliedByName: string,
  { noticeId, reply }: PdvNoticeReplyInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = new Date();
  const [saved] = await prisma.$transaction([
    prisma.pdvNotice.updateMany({
      where: { id: noticeId, tenantId, reply: null },
      data: { reply, repliedAt: now, repliedByName },
    }),
    prisma.pdvNotice.updateMany({
      where: { id: noticeId, tenantId, readAt: null },
      data: { readAt: now, readByName: repliedByName },
    }),
  ]);
  return saved.count === 1
    ? { ok: true }
    : { ok: false, error: "Este aviso já foi respondido ou não existe mais. Atualize a página para conferir." };
}

const REPLY_GONE = { ok: false, error: "Esta resposta mudou ou foi excluída. Atualize a página para conferir." } as const;

/**
 * Corrige (`text`) ou exclui (`null`) a resposta do Administrador. Excluir deixa
 * a mensagem como vista e sem resposta. Devolve o texto antigo para a auditoria.
 */
export async function changePdvNoticeReply(
  tenantId: string,
  noticeId: string,
  text: string | null
): Promise<{ ok: true; previous: string; authorName: string } | { ok: false; error: string }> {
  const current = await prisma.pdvNotice.findFirst({
    where: { id: noticeId, tenantId, reply: { not: null } },
    select: { reply: true, authorName: true },
  });
  if (!current?.reply) return REPLY_GONE;
  // Condicional no texto lido: duas telas abertas não atropelam uma à outra.
  const saved = await prisma.pdvNotice.updateMany({
    where: { id: noticeId, tenantId, reply: current.reply },
    data: text === null ? { reply: null, repliedAt: null, repliedByName: null } : { reply: text },
  });
  return saved.count === 1 ? { ok: true, previous: current.reply, authorName: current.authorName } : REPLY_GONE;
}
