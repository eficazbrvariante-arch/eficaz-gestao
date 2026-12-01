import Link from "next/link";
import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { ResellerLoginForm } from "./login-form";

export const metadata = { title: "Portal do Representante" };

export default async function EntrarRepresentantePage() {
  if (await getResellerSession()) redirect("/representante");

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <p className="text-2xl font-bold tracking-tight text-white">
            Eficaz BR <span className="text-emerald-400">Representantes</span>
          </p>
          <p className="mt-1 text-sm text-slate-400">Portal dos revendedores e expositores parceiros</p>
        </div>
        <div className="rounded-xl bg-white p-8 shadow-lg">
          <h1 className="mb-1 text-xl font-semibold text-slate-900">Entrar</h1>
          <p className="mb-6 text-sm text-slate-500">Use o usuário e a senha que a loja enviou para você.</p>
          <ResellerLoginForm />
          <p className="mt-6 text-xs text-slate-500">
            Esqueceu a senha? Fale com a Eficaz BR para receber uma nova.
          </p>
        </div>
        <p className="mt-6 text-center text-sm">
          <Link href="/login" className="text-slate-400 hover:text-white">
            É da equipe da loja? Entrar no sistema de gestão
          </Link>
        </p>
      </div>
    </div>
  );
}
