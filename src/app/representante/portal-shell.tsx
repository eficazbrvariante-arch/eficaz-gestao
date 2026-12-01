import Link from "next/link";
import type { ReactNode } from "react";
import { resellerLogoutAction } from "./actions";

/** Moldura do portal: identidade Eficaz BR, separada do painel da loja. */
export function PortalShell({
  resellerName,
  tenantName,
  children,
}: {
  resellerName: string;
  tenantName: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-950 text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-lg font-bold tracking-tight">
              {tenantName} <span className="text-emerald-400">· Representantes</span>
            </p>
            <p className="text-xs text-slate-400">{resellerName}</p>
          </div>
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            <Link href="/representante" className="hover:text-emerald-400">
              Meu painel
            </Link>
            <Link href="/representante/catalogo" className="hover:text-emerald-400">
              Catálogo e reposição
            </Link>
            <Link href="/representante/conta" className="hover:text-emerald-400">
              Minha senha
            </Link>
            <form action={resellerLogoutAction}>
              <button type="submit" className="text-slate-400 hover:text-white">
                Sair
              </button>
            </form>
          </nav>
        </div>
        <div className="h-1 bg-gradient-to-r from-emerald-500 via-emerald-400 to-transparent" />
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}

export function PortalCard({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      {title && <h2 className="mb-4 text-sm font-semibold text-slate-900">{title}</h2>}
      {children}
    </section>
  );
}
