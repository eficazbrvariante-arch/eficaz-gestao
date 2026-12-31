import { redirect } from "next/navigation";
import { getResellerSession, requireResellerAdmin } from "@/modules/reseller-portal/portal-session";
import { PinGate } from "./pin-gate";

/**
 * Cada página do administrativo chama isto no topo. Sem o PIN conferido no
 * servidor, devolve a tela de PIN no lugar da página (nenhum dado de ganho,
 * repasse ou acerto é carregado). Com o PIN, renova o prazo de 15 minutos.
 */
export async function adminGate() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  // O administrativo é do expositor; o motoboy só tem as telas do BR Mobile.
  if (session.channel === "MOBILE") redirect("/representante");
  if (!session.adminUnlocked) {
    return { session: null, gate: <PinGate hasPin={session.hasPin} /> } as const;
  }
  const admin = await requireResellerAdmin();
  if (!admin) return { session: null, gate: <PinGate hasPin={session.hasPin} /> } as const;
  return { session: admin, gate: null } as const;
}
