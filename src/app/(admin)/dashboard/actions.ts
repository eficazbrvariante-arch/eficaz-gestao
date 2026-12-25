"use server";

import { requireUser } from "@/lib/session";
import { canSell } from "@/lib/permissions";
import { getOnlineOrdersOverview, type OnlineOrdersOverview } from "@/modules/orders/online-orders-overview";

/** Atualização automática do quadro de pedidos. Mesma permissão da tela de Pedidos. */
export async function refreshOnlineOrdersAction(): Promise<OnlineOrdersOverview | null> {
  const user = await requireUser();
  if (!canSell(user.role)) return null;
  return getOnlineOrdersOverview(user.tenantId);
}
