import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { listResellerPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";

/**
 * Atualização automática das mensagens no PDV do expositor. Fica em
 * `/representante` porque o cookie do portal só vale nesse caminho. O expositor
 * vem da sessão, nunca de parâmetro: um PDV não consegue pedir a conversa de outro.
 */
export async function GET() {
  const session = await getResellerSession();
  if (!session) return Response.json({ error: "Sessão expirada." }, { status: 401 });
  return Response.json({ notices: await listResellerPdvNotices(session.tenantId, session.resellerId) });
}
