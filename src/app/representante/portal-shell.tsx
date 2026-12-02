import type { ReactNode } from "react";
import { PortalNav } from "./portal-nav";

/** Marca Eficaz BR em texto (verde, preto e branco), usada no menu e no login. */
export function EficazLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="leading-none select-none">
      <p
        className={
          compact
            ? "whitespace-nowrap text-xl font-black italic tracking-tight text-white"
            : "whitespace-nowrap text-[28px] font-black italic tracking-tight text-white"
        }
      >
        <span className="text-green-500">E</span>FICAZ <span className="text-green-500">BR</span>
      </p>
      {!compact && (
        <p className="mt-1.5 whitespace-nowrap text-[9px] font-semibold tracking-[0.22em] text-white/80">
          ELETRÔNICOS E ACESSÓRIOS
        </p>
      )}
    </div>
  );
}

/**
 * Moldura do portal, separada do painel da loja: menu lateral preto no
 * computador, barra de baixo no celular. O PDV (atendimento) fica sempre
 * aberto; as telas do administrativo pedem o PIN.
 */
export function PortalShell({
  resellerName,
  adminUnlocked,
  children,
}: {
  resellerName: string;
  adminUnlocked: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 print:hidden flex-col overflow-hidden bg-neutral-950 md:flex">
        <div className="pointer-events-none absolute -left-12 -top-10 h-14 w-28 -rotate-45 bg-gradient-to-r from-green-600 to-lime-400" />
        <div className="relative px-6 pb-6 pt-12">
          <EficazLogo />
        </div>
        <PortalNav adminUnlocked={adminUnlocked} variant="sidebar" />
        <div className="pointer-events-none absolute -bottom-16 -right-16 h-48 w-24 rotate-45 bg-gradient-to-b from-lime-400 to-green-700" />
      </aside>

      <header className="sticky top-0 z-20 flex print:hidden items-center justify-between bg-neutral-950 px-4 py-3 md:hidden">
        <EficazLogo compact />
        <span className="max-w-[50%] truncate text-xs text-white/70">{resellerName}</span>
      </header>

      <main className="px-4 pb-28 pt-5 md:ml-64 md:px-8 md:pb-10 md:pt-8 print:m-0 print:p-0">{children}</main>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-800 bg-neutral-950 md:hidden print:hidden">
        <PortalNav adminUnlocked={adminUnlocked} variant="bottom" />
      </div>
    </div>
  );
}

export function PortalCard({
  title,
  icon,
  actions,
  children,
  className = "",
}: {
  title?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && (
            <h2 className="flex items-center gap-2 text-lg font-bold text-neutral-900">
              {icon && <span className="text-green-600">{icon}</span>}
              {title}
            </h2>
          )}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Cartão de número. `tone="gain"` destaca em verde (ganhos). */
export function PortalStat({
  label,
  value,
  hint,
  icon,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: ReactNode;
  tone?: "default" | "gain" | "warn";
}) {
  const box =
    tone === "gain"
      ? "border-green-500 bg-green-50"
      : tone === "warn"
        ? "border-amber-300 bg-amber-50"
        : "border-neutral-200 bg-white";
  const valueColor = tone === "gain" ? "text-green-700" : tone === "warn" ? "text-amber-700" : "text-neutral-900";
  return (
    <div className={`flex items-center gap-4 rounded-2xl border-2 p-4 shadow-sm ${box}`}>
      {icon && (
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-green-100 text-green-700">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <p className="text-sm text-neutral-600">{label}</p>
        <p className={`truncate text-2xl font-bold ${valueColor}`}>{value}</p>
        {hint && <p className="text-xs text-neutral-500">{hint}</p>}
      </div>
    </div>
  );
}

export function PortalPageTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-bold text-neutral-900 md:text-3xl">{title}</h1>
      {description && <p className="mt-1 text-neutral-600">{description}</p>}
    </div>
  );
}
