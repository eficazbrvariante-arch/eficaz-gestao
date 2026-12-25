import { logoutAction } from "@/app/(admin)/actions";
import { isStockCollaborator, ROLE_LABELS } from "@/lib/permissions";
import { GlobalSearch } from "@/components/admin/global-search";
import { MobileMenuButton } from "@/components/admin/mobile-menu-button";
import type { UserRole } from "@/generated/prisma/enums";

export function Topbar({ name, role }: { name: string; role: UserRole }) {
  return (
    <header className="flex items-center gap-3 border-b border-border bg-sidebar px-4 py-3 sm:px-6 print:hidden">
      <div className="flex min-w-0 flex-1 items-center">
        <MobileMenuButton />
        {/* Esse perfil só tem as telas dele: não há o que buscar. */}
        {!isStockCollaborator(role) && <GlobalSearch role={role} />}
      </div>
      <p className="min-w-0 text-right text-sm leading-tight">
        <span className="block truncate font-medium text-foreground">{name}</span>
        <span className="block truncate text-xs text-text-secondary">{ROLE_LABELS[role] ?? role}</span>
      </p>
      <form action={logoutAction} className="shrink-0 md:hidden">
        <button
          type="submit"
          className="min-h-10 rounded-md border border-border px-3 text-sm text-text-secondary hover:bg-surface-hover"
        >
          Sair
        </button>
      </form>
    </header>
  );
}
