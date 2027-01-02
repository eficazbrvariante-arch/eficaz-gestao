import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { listResellerPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";

/**
 * Atualização automática das mensagens do expositor e do motoboy. Fica em
 * `/representante` porque o cookie do portal só vale nesse caminho. Quem é
 * vem da sessão, nunca de parâmetro: um não consegue pedir a conversa de outro.
 */
export async function GET() {
  const session = await getResellerSession();
  if (!session) return Response.json({ error: "Sessão expirada." }, { status: 401 });
  return Response.json({ notices: await listResellerPdvNotices(session.tenantId, session.resellerId, session.channel) });
}
