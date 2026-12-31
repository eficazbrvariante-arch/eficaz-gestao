import type { ReactNode } from "react";
import { LogOut } from "lucide-react";
import { resellerLogoutAction } from "../../actions";
import { EficazLogo } from "../../portal-shell";
import { MobileNav } from "./mobile-nav";

/** Moldura das telas do motoboy: preta e verde, uma coluna, feita para o celular. */
export function MobileShell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="eficaz-admin">
      <div className="min-h-screen bg-background text-foreground">
        <header className="sticky top-0 z-20 border-b-2 border-brand bg-sidebar print:hidden">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
            <div>
              <EficazLogo compact />
              <p className="mt-1 text-xs font-bold tracking-widest text-brand">MOBILE</p>
            </div>
            <form action={resellerLogoutAction}>
              <button
                type="submit"
                aria-label={`Sair da conta de ${name}`}
                className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-foreground hover:bg-surface-hover"
              >
                <LogOut aria-hidden="true" className="h-5 w-5" />
                Sair
              </button>
            </form>
          </div>
        </header>
        <main className="mx-auto max-w-xl px-4 pb-28 pt-5">{children}</main>
        <MobileNav />
      </div>
    </div>
  );
}
