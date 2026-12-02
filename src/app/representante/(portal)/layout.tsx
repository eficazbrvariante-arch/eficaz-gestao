import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { PortalShell } from "../portal-shell";

export const metadata = { title: "Portal do Representante · Eficaz BR" };

/** Toda página do portal passa por aqui: sem sessão de representante válida, volta ao login. */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  return (
    <PortalShell resellerName={session.name} adminUnlocked={session.adminUnlocked}>
      {children}
    </PortalShell>
  );
}
