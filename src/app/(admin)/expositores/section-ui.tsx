import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, ChevronDown, type LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { SectionTitle } from "../dashboard/dashboard-ui";

/** Peças visuais das telas internas de Expositores, no mesmo desenho da tela principal. */

export function BackLink({ href = "/expositores", children = "Voltar" }: { href?: string; children?: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
    >
      <ArrowLeft aria-hidden="true" className="h-4 w-4" />
      {children}
    </Link>
  );
}

/** Título do quadro com a ação ao lado (ex.: "Editar dados"). */
export function SectionHeader({
  icon,
  title,
  action,
}: {
  icon: LucideIcon;
  title: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 [&_h2]:mb-0">
      <SectionTitle icon={icon}>{title}</SectionTitle>
      {action}
    </div>
  );
}

export type SummaryItem = { label: string; value: ReactNode; full?: boolean };

/** Resumo só de leitura dos dados que o formulário edita. */
export function SummaryList({ items }: { items: SummaryItem[] }) {
  return (
    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className={clsx("rounded-lg bg-surface-elevated px-3 py-2", item.full && "sm:col-span-2")}>
          <dt className="text-xs text-text-secondary">{item.label}</dt>
          <dd className="break-words font-semibold text-foreground">
            {item.value || <span className="font-normal text-text-secondary">Não informado</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function FilterTab({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={clsx(
        "inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold",
        active
          ? "border-brand bg-brand text-brand-contrast"
          : "border-border bg-surface-elevated text-foreground hover:bg-surface-hover"
      )}
    >
      {children}
    </Link>
  );
}

/** Lista comprida: mostra os primeiros e guarda o resto atrás de "Ver mais". */
export function CollapsibleList({ items, preview = 6 }: { items: ReactNode[]; preview?: number }) {
  const rest = items.slice(preview);
  return (
    <>
      <ul className="divide-y divide-border text-sm">{items.slice(0, preview)}</ul>
      {rest.length > 0 && (
        <details className="group border-t border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronDown aria-hidden="true" className="h-4 w-4 transition-transform group-open:rotate-180" />
            <span className="group-open:hidden">Ver mais {rest.length}</span>
            <span className="hidden group-open:inline">Mostrar menos</span>
          </summary>
          <ul className="divide-y divide-border text-sm">{rest}</ul>
        </details>
      )}
    </>
  );
}
