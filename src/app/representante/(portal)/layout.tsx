import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { PortalShell } from "../portal-shell";
import { MobileShell } from "./mobile/mobile-shell";

export const metadata = { title: "Portal do Representante · Eficaz BR" };

/** Toda página do portal passa por aqui: sem sessão de representante válida, volta ao login. */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  if (session.channel === "MOBILE") return <MobileShell name={session.name}>{children}</MobileShell>;
  return (
    <PortalShell resellerName={session.name} adminUnlocked={session.adminUnlocked}>
      {children}
    </PortalShell>
  );
}
