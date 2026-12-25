import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/format";
import type { PdvNoticeInput } from "@/lib/validations/pdv-notice";

/** Quantos o PDV mostra: é um lembrete do que já foi avisado, não o histórico. */
const PDV_LIST_LIMIT = 5;
const UNREAD_LIMIT = 30;
const READ_LIMIT = 20;

export type PdvNoticeView = {
  id: string;
  message: string;
  authorName: string;
  /** Só quando o login aberto era de outra pessoa. */
  sentByName: string | null;
  createdAt: string;
  read: boolean;
};

export type PdvNoticesOverview = {
  updatedAt: string;
  unreadCount: number;
  unread: PdvNoticeView[];
  read: PdvNoticeView[];
};

type NoticeRow = {
  id: string;
  message: string;
  authorId: string;
  authorName: string;
  sentById: string;
  sentByName: string;
  createdAt: Date;
  readAt: Date | null;
};

const toView = (row: NoticeRow): PdvNoticeView => ({
  id: row.id,
  message: row.message,
  authorName: row.authorName,
  sentByName: row.sentById === row.authorId ? null : row.sentByName,
  createdAt: formatDateTime(row.createdAt),
  read: row.readAt !== null,
});

export async function listRecentPdvNotices(tenantId: string): Promise<PdvNoticeView[]> {
  const rows = await prisma.pdvNotice.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: PDV_LIST_LIMIT,
  });
  return rows.map(toView);
}

export async function createPdvNotice(
  tenantId: string,
  sentBy: { id: string; name: string },
  input: PdvNoticeInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const author = await prisma.user.findFirst({
    where: { id: input.authorId, tenantId, active: true },
    select: { id: true, name: true },
  });
  if (!author) return { ok: false, error: "Colaborador não encontrado. Escolha o nome de novo." };

  await prisma.pdvNotice.create({
    data: {
      tenantId,
      message: input.message,
      authorId: author.id,
      authorName: author.name,
      sentById: sentBy.id,
      sentByName: sentBy.name,
    },
  });
  return { ok: true };
}

export async function getPdvNoticesOverview(tenantId: string, now = new Date()): Promise<PdvNoticesOverview> {
  const [unreadCount, unread, read] = await Promise.all([
    prisma.pdvNotice.count({ where: { tenantId, readAt: null } }),
    prisma.pdvNotice.findMany({
      where: { tenantId, readAt: null },
      orderBy: { createdAt: "desc" },
      take: UNREAD_LIMIT,
    }),
    prisma.pdvNotice.findMany({
      where: { tenantId, readAt: { not: null } },
      orderBy: { createdAt: "desc" },
      take: READ_LIMIT,
    }),
  ]);
  return {
    updatedAt: formatDateTime(now).slice(-5),
    unreadCount,
    unread: unread.map(toView),
    read: read.map(toView),
  };
}

/** Só tira o destaque: o aviso continua registrado. */
export async function markPdvNoticeRead(tenantId: string, noticeId: string, readByName: string) {
  await prisma.pdvNotice.updateMany({
    where: { id: noticeId, tenantId, readAt: null },
    data: { readAt: new Date(), readByName },
  });
}
