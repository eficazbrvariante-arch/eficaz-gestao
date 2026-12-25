"use server";

import { requireUser } from "@/lib/session";
import { canReviewPdvNotices, canSell } from "@/lib/permissions";
import { pdvNoticeReplySchema, type PdvNoticeReplyInput } from "@/lib/validations/pdv-notice";
import { getOnlineOrdersOverview, type OnlineOrdersOverview } from "@/modules/orders/online-orders-overview";
import {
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

export async function refreshPdvNoticesAction(): Promise<PdvNoticesOverview | null> {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role)) return null;
  return getPdvNoticesOverview(user.tenantId);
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
