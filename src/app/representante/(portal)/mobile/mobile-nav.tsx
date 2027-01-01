"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { House, PackagePlus, Receipt, ShoppingCart, UsersRound, Wallet } from "lucide-react";
import { clsx } from "@/lib/clsx";

const ITEMS = [
  { href: "/representante", label: "Início", icon: House },
  { href: "/representante/mobile/vendas", label: "Vendas", icon: Receipt },
  { href: "/representante/mobile/vender", label: "Vender", icon: ShoppingCart },
  { href: "/representante/mobile/clientes", label: "Clientes", icon: UsersRound },
  { href: "/representante/mobile/reposicao", label: "Reposição", icon: PackagePlus },
  { href: "/representante/mobile/fechamento", label: "Fechar", icon: Wallet },
] as const;

/** Menu fixo embaixo, ao alcance do polegar. */
export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Menu" className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)] print:hidden">
      <ul className="mx-auto flex max-w-xl px-1 py-2">
        {ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-semibold",
                  active ? "bg-brand text-brand-contrast" : "text-foreground hover:bg-surface-hover"
                )}
              >
                <Icon aria-hidden="true" className="h-6 w-6" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
