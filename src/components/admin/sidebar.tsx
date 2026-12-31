"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown, LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { logoutAction } from "@/app/(admin)/actions";
import { clsx } from "@/lib/clsx";
import { activeNavHref, navGroupsForRole, type NavGroupId, type NavItem } from "./nav-items";
import { useMobileSidebar } from "./mobile-sidebar-context";
import type { UserRole } from "@/generated/prisma/enums";

/** Azul, amarelo e verde da bandeira. O azul é escuro como o fundo do menu, por isso tem contorno. */
const TONES: Record<NonNullable<NavItem["tone"]>, string> = {
  blue: "bg-[#002776] text-white ring-1 ring-inset ring-[#5b84d6] hover:bg-[#0a3a9c]",
  yellow: "bg-[#ffdf00] text-[#0a0f0d] hover:bg-[#ffe940]",
  green: "bg-brand text-brand-contrast hover:bg-brand-hover",
};

function NavLink({ item, isActive }: { item: NavItem; isActive: boolean }) {
  const Icon = item.icon;
  if (!item.available) {
    return (
      <span className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-text-secondary">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span className="flex-1">{item.label}</span>
        <span className="rounded bg-surface-hover px-1.5 py-0.5 text-xs">em breve</span>
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={isActive ? "page" : undefined}
      className={clsx(
        "flex min-h-10 items-center gap-3 rounded-xl px-4 py-2 text-[15px] transition-colors duration-150",
        item.tone && "font-semibold shadow",
        item.tone && TONES[item.tone],
        // Com a cor fixa, a página aberta ganha o contorno branco.
        item.tone && isActive && "outline-2 -outline-offset-2 outline-white",
        !item.tone &&
          (isActive ? "bg-brand font-semibold text-brand-contrast shadow" : "text-foreground hover:bg-surface-hover")
      )}
    >
      <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
      {item.label}
    </Link>
  );
}

export function Sidebar({ role }: { role: UserRole }) {
  const pathname = usePathname();
  const { items, groups, flat } = navGroupsForRole(role);
  const activeHref = activeNavHref(items, pathname);
  const { isOpen, close, isCollapsed, toggleCollapsed } = useMobileSidebar();
  // Só o que a pessoa abriu/fechou à mão. Sem escolha, fica aberto o grupo da
  // página atual. O layout não remonta ao navegar, então a escolha se mantém.
  const [toggled, setToggled] = useState<Partial<Record<NavGroupId, boolean>>>({});

  useEffect(() => {
    close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <>
      {isOpen && (
        <div
          className={clsx(
            "fixed inset-0 z-40 bg-slate-900/40",
            // Recolhido, a gaveta (e o véu atrás dela) também valem no desktop.
            !isCollapsed && "md:hidden"
          )}
          onClick={close}
          aria-hidden="true"
        />
      )}
      <aside
        data-mve="A1"
        // Recolhido e fechado, a barra fica fora da tela em QUALQUER largura —
        // sem `inert`, quem navega por teclado sairia do botão de menu e
        // passaria por ~20 links invisíveis antes de chegar ao conteúdo. Nunca
        // vale quando está expandida (aí ela é coluna visível do layout).
        inert={isCollapsed && !isOpen}
        className={clsx(
          "fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col overflow-hidden border-r border-border bg-sidebar transition-transform duration-200 ease-in-out print:hidden",
          // Expandido, vira coluna do layout a partir de `md`, presa à altura da
          // tela: o menu continua à vista em página longa. Recolhido, continua
          // sendo a gaveta sobreposta em qualquer largura — é o que devolve os
          // 256px de largura pro conteúdo (ex.: o PDV).
          !isCollapsed && "md:sticky md:top-0 md:z-auto md:h-screen md:translate-x-0",
          isOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Cantos verdes: mesma assinatura visual do portal do representante. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-12 -top-10 h-14 w-28 -rotate-45 bg-gradient-to-r from-green-600 to-lime-400"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -right-16 h-36 w-24 rotate-45 bg-gradient-to-b from-lime-400 to-green-700"
        />
        <div className="relative flex items-center justify-between gap-2 px-6 pb-4 pt-8">
          <p className="select-none whitespace-nowrap leading-none">
            <span className="block text-[28px] font-black italic tracking-tight text-foreground">
              <span className="text-brand">E</span>FICAZ
            </span>
            <span className="mt-1.5 block text-[11px] font-semibold uppercase tracking-[0.3em] text-text-secondary">
              Gestão
            </span>
          </p>
          <button
            type="button"
            onClick={() => {
              close();
              toggleCollapsed();
            }}
            title={
              isCollapsed
                ? "Fixar o menu de volta ao lado do conteúdo"
                : "Recolher menu — reabre pelo botão de menu na barra de cima"
            }
            aria-label={isCollapsed ? "Fixar menu de navegação" : "Recolher menu de navegação"}
            className="hidden shrink-0 rounded-md p-1.5 text-text-muted hover:bg-surface-hover hover:text-foreground md:block"
          >
            {isCollapsed ? (
              <PanelLeftOpen className="h-5 w-5" />
            ) : (
              <PanelLeftClose className="h-5 w-5" />
            )}
          </button>
        </div>
        <nav aria-label="Menu principal" className="relative min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 [scrollbar-color:var(--border-active)_transparent] [scrollbar-width:thin]">
          {groups.map((group) => {
            const renderLinks = (items: NavItem[]) =>
              items.map((item) => <NavLink key={item.href} item={item} isActive={item.href === activeHref} />);
            if (flat || group.id === "principal") {
              return (
                <div key={group.id} className="space-y-1">
                  {renderLinks(group.items)}
                </div>
              );
            }

            const hasActive = group.items.some((item) => item.href === activeHref);
            const expanded = toggled[group.id] ?? hasActive;
            const panelId = `menu-${group.id}`;
            return (
              <div key={group.id} className="border-t border-border pt-1">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => setToggled((current) => ({ ...current, [group.id]: !expanded }))}
                  className={clsx(
                    "flex min-h-9 w-full items-center justify-between rounded-xl px-4 py-1.5 text-left text-sm font-semibold hover:bg-surface-hover",
                    hasActive ? "text-brand" : "text-foreground"
                  )}
                >
                  {group.label}
                  <ChevronDown
                    aria-hidden="true"
                    className={clsx("h-4 w-4 shrink-0 text-text-secondary", expanded && "rotate-180")}
                  />
                </button>
                <div id={panelId} hidden={!expanded} className="space-y-1 pb-1">
                  {renderLinks(group.items)}
                </div>
              </div>
            );
          })}
        </nav>
        {/* No celular o "Sair" fica na barra de cima, sem precisar abrir o menu. */}
        <form action={logoutAction} className="relative hidden border-t border-border px-3 py-2 md:block">
          <button
            type="submit"
            className="flex min-h-10 items-center gap-3 rounded-xl px-4 text-sm text-text-secondary hover:bg-surface-hover hover:text-foreground"
          >
            <LogOut aria-hidden="true" className="h-4 w-4" />
            Sair
          </button>
        </form>
      </aside>
    </>
  );
}
