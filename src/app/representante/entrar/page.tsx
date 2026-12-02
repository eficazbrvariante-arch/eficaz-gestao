import Link from "next/link";
import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { ResellerLoginForm } from "./login-form";
import { EficazLogo } from "../portal-shell";

export const metadata = { title: "Portal do Representante · Eficaz BR" };

export default async function EntrarRepresentantePage() {
  if (await getResellerSession()) redirect("/representante");

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-neutral-950 px-4 py-12">
      <div className="pointer-events-none absolute -left-16 -top-16 h-40 w-72 -rotate-45 bg-gradient-to-r from-green-600 to-lime-400" />
      <div className="pointer-events-none absolute -bottom-24 -right-20 h-72 w-32 rotate-45 bg-gradient-to-b from-lime-400 to-green-700" />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <EficazLogo />
          <p className="mt-4 text-sm text-white/70">Portal dos revendedores e expositores parceiros</p>
        </div>
        <div className="rounded-2xl bg-white p-8 shadow-lg">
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
