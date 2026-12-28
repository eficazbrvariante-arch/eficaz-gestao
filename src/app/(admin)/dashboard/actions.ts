"use server";

import { requireUser } from "@/lib/session";
import { canReviewPdvNotices, canSell } from "@/lib/permissions";
import { pdvNoticeReplySchema, type PdvNoticeReplyInput } from "@/lib/validations/pdv-notice";
import { recordAudit } from "@/modules/audit/audit-service";
import { getOnlineOrdersOverview, type OnlineOrdersOverview } from "@/modules/orders/online-orders-overview";
import {
  changePdvNoticeReply,
  getPdvNoticesOverview,
  markPdvNoticeRead,
  replyToPdvNotice,
  type PdvNoticesOverview,
} from "@/modules/pdv-notices/pdv-notice-service";

/** Atualização automática do quadro de pedidos. Mesma permissão da tela de Pedidos. */
export async function refreshOnlineOrdersAction(): Promise<OnlineOrdersOverview | null> {
  const user = await requireUser();
  if (!canSell(user.role)) return null;
  return getOnlineOrdersOverview(user.tenantId);
}

export async function markPdvNoticeReadAction(noticeId: string): Promise<PdvNoticesOverview | null> {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role) || typeof noticeId !== "string") return null;
  await markPdvNoticeRead(user.tenantId, noticeId, user.name ?? user.email ?? "Usuário");
  return getPdvNoticesOverview(user.tenantId);
}

export async function replyPdvNoticeAction(
  input: PdvNoticeReplyInput
): Promise<{ error: string } | { overview: PdvNoticesOverview }> {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role)) return { error: "Seu perfil não pode responder avisos do PDV." };

  const parsed = pdvNoticeReplySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await replyToPdvNotice(user.tenantId, user.name ?? user.email ?? "Usuário", parsed.data);
  if (!result.ok) return { error: result.error };
  return { overview: await getPdvNoticesOverview(user.tenantId) };
}

async function changeReply(noticeId: string, text: string | null): Promise<{ error: string } | { overview: PdvNoticesOverview }> {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role)) return { error: "Seu perfil não pode mexer nas respostas do PDV." };
  if (typeof noticeId !== "string") return { error: "Aviso não encontrado." };

  const result = await changePdvNoticeReply(user.tenantId, noticeId, text);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: text === null ? "pdv_notice.reply_delete" : "pdv_notice.reply_edit",
    entity: "PdvNotice",
    entityId: noticeId,
    description:
      text === null
        ? `Excluiu a resposta para ${result.authorName}: "${result.previous}"`
        : `Editou a resposta para ${result.authorName}: "${result.previous}" → "${text}"`,
  });
  return { overview: await getPdvNoticesOverview(user.tenantId) };
}

export async function editPdvNoticeReplyAction(input: PdvNoticeReplyInput) {
  const parsed = pdvNoticeReplySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  return changeReply(parsed.data.noticeId, parsed.data.reply);
}

export async function deletePdvNoticeReplyAction(noticeId: string) {
  return changeReply(noticeId, null);
}
