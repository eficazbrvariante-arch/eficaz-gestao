"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { clsx } from "@/lib/clsx";

const CostVisibility = createContext<{ visible: boolean; toggle: () => void }>({
  visible: false,
  toggle: () => {},
});

/**
 * Esconde o custo na tela, para o dono poder mostrá-la a outras pessoas. Começa
 * sempre oculto e não guarda a escolha: reabrir a página esconde de novo. É só
 * visual — quem pode receber o custo continua decidido por `canViewProductCost`.
 */
export function CostVisibilityProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <CostVisibility.Provider value={{ visible, toggle: () => setVisible((current) => !current) }}>
      {children}
    </CostVisibility.Provider>
  );
}

/** Um valor de custo: só aparece depois de clicar em "Visualizar". */
export function CostValue({ children }: { children: ReactNode }) {
  const { visible } = useContext(CostVisibility);
  if (visible) return <>{children}</>;
  return (
    <>
      <span aria-hidden="true">••••</span>
      <span className="sr-only">valor oculto</span>
    </>
  );
}

export function CostToggle({ className }: { className?: string }) {
  const { visible, toggle } = useContext(CostVisibility);
  const Icon = visible ? EyeOff : Eye;
  return (
    <button
      type="button"
      onClick={toggle}
      className={clsx(
        "inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-3 text-sm font-semibold text-foreground hover:bg-surface-hover",
        className
      )}
    >
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span>
        {visible ? "Ocultar" : "Visualizar"}
        <span className="sr-only"> custo</span>
      </span>
    </button>
  );
}
