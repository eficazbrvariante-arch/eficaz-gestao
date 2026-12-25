"use server";

import { requireUser } from "@/lib/session";
import { canReviewPdvNotices, canSell } from "@/lib/permissions";
import { getOnlineOrdersOverview, type OnlineOrdersOverview } from "@/modules/orders/online-orders-overview";
import {
  getPdvNoticesOverview,
  markPdvNoticeRead,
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
