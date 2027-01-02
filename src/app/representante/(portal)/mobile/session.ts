import { redirect } from "next/navigation";
import { getResellerSession, requireMobilePanel } from "@/modules/reseller-portal/portal-session";

/** Toda página do motoboy chama isto: expositor volta para o PDV dele. */
export async function requireMobileSession() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  if (session.channel !== "MOBILE") redirect("/representante");
  return session;
}

/** Páginas com ganho do motoboy: só com o PIN. Sem ele, nenhum valor é carregado. */
export async function mobilePanelSession() {
  const { hasPin } = await requireMobileSession();
  return { session: await requireMobilePanel(), hasPin };
}
