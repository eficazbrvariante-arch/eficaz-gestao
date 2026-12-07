"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Handshake,
  House,
  KeyRound,
  Lock,
  LogOut,
  Package,
  Receipt,
  ShoppingCart,
  Users,
  Wallet,
} from "lucide-react";
import { lockAdminAction, resellerLogoutAction } from "./actions";

const ITEMS = [
  { href: "/representante", label: "Vender", long: "Vender (PDV)", icon: ShoppingCart, admin: false },
  { href: "/representante/admin", label: "Painel", long: "Meu painel", icon: House, admin: true },
  { href: "/representante/admin/vendas", label: "Vendas", long: "Histórico de vendas", icon: Receipt, admin: true },
  { href: "/representante/admin/clientes", label: "Clientes", long: "Clientes", icon: Users, admin: true },
  { href: "/representante/admin/fechamento", label: "Caixa", long: "Fechamento de caixa", icon: Wallet, admin: true },
  { href: "/representante/admin/reposicao", label: "Reposição", long: "Reposição", icon: Package, admin: true },
  { href: "/representante/admin/acertos", label: "Acertos", long: "Acertos", icon: Handshake, admin: true },
  { href: "/representante/admin/conta", label: "Senha", long: "Senha e PIN", icon: KeyRound, admin: true },
] as const;

function isActive(pathname: string, href: string) {
  if (href === "/representante" || href === "/representante/admin") return pathname === href;
  return pathname.startsWith(href);
}

export function PortalNav({ adminUnlocked, variant }: { adminUnlocked: boolean; variant: "sidebar" | "bottom" }) {
  const pathname = usePathname();

  if (variant === "bottom") {
    return (
      <nav className="flex overflow-x-auto px-1 py-1.5">
        {ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex min-w-[64px] flex-1 flex-col items-center gap-0.5 rounded-lg px-2 py-1.5 text-[11px] font-medium ${
                active ? "bg-green-600 text-white" : "text-white/75"
              }`}
            >
              <span className="relative">
                <Icon className="h-5 w-5" />
                {item.admin && !adminUnlocked && <Lock className="absolute -right-2 -top-1 h-3 w-3 text-white/60" />}
              </span>
              {item.label}
            </Link>
          );
        })}
      </nav>
    );
  }

  return (
    <nav className="relative flex flex-1 flex-col gap-1 px-3">
      {ITEMS.map((item, index) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <div key={item.href}>
            {index === 1 && (
              <p className="mb-1 mt-4 flex items-center gap-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/45">
                {!adminUnlocked && <Lock className="h-3 w-3" />}
                Administrativo
              </p>
            )}
            <Link
              href={item.href}
              className={`flex items-center gap-3 rounded-xl px-4 py-3 text-[15px] transition ${
                active ? "bg-green-600 font-semibold text-white shadow" : "text-white/85 hover:bg-white/10"
              }`}
            >
              <Icon className="h-5 w-5" />
              {item.long}
            </Link>
          </div>
        );
      })}
      <div className="mt-auto space-y-1 pb-24 pt-6">
        {adminUnlocked && (
          <form action={lockAdminAction}>
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-white/70 hover:bg-white/10"
            >
              <Lock className="h-4 w-4" />
              Sair do administrativo
            </button>
          </form>
        )}
        <form action={resellerLogoutAction}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-white/60 hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            Sair do portal
          </button>
        </form>
      </div>
    </nav>
  );
}
