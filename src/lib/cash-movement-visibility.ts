import type { UserRole } from "@/generated/prisma/enums";

type MovementForVisibility = {
  type: "WITHDRAWAL" | "SUPPLY";
  user: { role: UserRole };
  performedBy: { role: UserRole } | null;
};

/**
 * Lista "Movimentações do caixa" (`/caixa`): a sangria feita pelo
 * Administrador só aparece pra ele mesmo — vendedor e gerente não veem
 * (pedido do dono, 27/12/2026). Vale quem FEZ a sangria (`performedBy`), não
 * quem estava logado; nas antigas, sem esse campo, vale quem registrou.
 *
 * Só esconde da lista: o valor continua descontado do esperado na gaveta
 * (`getCashSummary`) e aparece no histórico e nos relatórios do Administrador.
 */
export function visibleCashMovements<T extends MovementForVisibility>(
  movements: T[],
  viewerRole: UserRole
): T[] {
  if (viewerRole === "ADMIN") return movements;
  return movements.filter(
    (m) => m.type !== "WITHDRAWAL" || (m.performedBy ?? m.user).role !== "ADMIN"
  );
}
