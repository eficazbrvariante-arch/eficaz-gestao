import { requireUser } from "@/lib/session";
import { canSell } from "@/lib/permissions";
import { listRecentPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";

/**
 * Atualização automática dos avisos no PDV. É rota, e não Server Action, porque
 * as actions rodam em fila: uma consulta lenta aqui seguraria o fechamento da venda.
 */
export async function GET() {
  const user = await requireUser();
  if (!canSell(user.role)) return Response.json({ error: "Sem permissão." }, { status: 403 });
  return Response.json({ notices: await listRecentPdvNotices(user.tenantId) });
}
