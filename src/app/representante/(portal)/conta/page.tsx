import { PortalCard } from "../../portal-shell";
import { ChangePasswordForm } from "./change-password-form";

export default function RepresentanteContaPage() {
  return (
    <div className="max-w-md">
      <h1 className="mb-6 text-xl font-semibold text-slate-900">Minha senha</h1>
      <PortalCard>
        <ChangePasswordForm />
      </PortalCard>
    </div>
  );
}
