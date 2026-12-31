import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";

/** Toda página do motoboy chama isto: expositor volta para o PDV dele. */
export async function requireMobileSession() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  if (session.channel !== "MOBILE") redirect("/representante");
  return session;
}
