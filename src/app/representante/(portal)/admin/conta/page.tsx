import { Lock, LogOut } from "lucide-react";
import { lockAdminAction, resellerLogoutAction } from "../../../actions";
import { PortalCard, PortalPageTitle } from "../../../portal-shell";
import { adminGate } from "../admin-gate";
import { ChangePasswordForm } from "./change-password-form";
import { ChangePinForm } from "./change-pin-form";

export default async function RepresentanteContaPage() {
  const { session, gate } = await adminGate();
  if (!session) return gate;

  return (
    <div>
      <PortalPageTitle title="Senha e PIN" description={session.name} />
      <div className="grid max-w-4xl grid-cols-1 gap-6 md:grid-cols-2">
        <PortalCard title="PIN do administrativo">
          <ChangePinForm />
        </PortalCard>
        <PortalCard title="Senha do portal">
          <ChangePasswordForm />
        </PortalCard>
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <form action={lockAdminAction}>
          <button
            type="submit"
            className="flex items-center gap-2 rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-neutral-700"
          >
            <Lock className="h-4 w-4" />
            Sair do administrativo
          </button>
        </form>
        <form action={resellerLogoutAction}>
          <button
            type="submit"
            className="flex items-center gap-2 rounded-xl border border-neutral-300 bg-white px-4 py-2.5 text-sm font-medium text-neutral-700"
          >
            <LogOut className="h-4 w-4" />
            Sair do portal
          </button>
        </form>
      </div>
    </div>
  );
}
