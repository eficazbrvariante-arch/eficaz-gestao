import { requireUser } from "@/lib/session";
import { canReviewPdvNotices } from "@/lib/permissions";
import { getPdvNoticesOverview } from "@/modules/pdv-notices/pdv-notice-service";

/**
 * Mensagens de todos os PDVs, para o Administrador. É rota, e não Server Action,
 * porque o quadro também fica no PDV: uma action lenta seguraria o fechamento da venda.
 */
export async function GET() {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role)) return Response.json({ error: "Sem permissão." }, { status: 403 });
  return Response.json(await getPdvNoticesOverview(user.tenantId));
}
