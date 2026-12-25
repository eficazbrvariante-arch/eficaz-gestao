import {
  canManageProducts,
  canManageRepairOrders,
  canSell,
  isStockCollaborator,
} from "@/lib/permissions";
import type { UserRole } from "@/generated/prisma/enums";

export const MIN_SEARCH_LENGTH = 2;

/**
 * O que cada perfil encontra na busca geral. Espelha o que ele já alcança
 * pelo menu — a busca é um atalho, nunca uma permissão nova.
 */
export function searchScopeForRole(role: UserRole) {
  const allowed = !isStockCollaborator(role);
  return {
    /** Vendedor vê preço e estoque (já vê no PDV), mas não abre o cadastro. */
    products: allowed && (canManageProducts(role) || canSell(role)),
    openProducts: canManageProducts(role),
    customers: allowed,
    /** Só pelo número exato, igual à tela de Troca. */
    sales: canSell(role),
    orders: canSell(role),
    repairs: canManageRepairOrders(role),
  };
}

/** Número de cupom, pedido ou OS: "123" ou "#123". `null` se não for um número desses. */
export function parseRecordNumber(term: string): number | null {
  const match = /^#?\s*(\d{1,9})$/.exec(term.trim());
  return match ? Number(match[1]) : null;
}

/** CPF/telefone digitado só com números também acha o cadastro com pontuação. */
export function contactVariants(term: string): string[] {
  const digits = term.replace(/\D/g, "");
  const variants = [term];
  // Texto com letras nunca é documento/telefone.
  if (/[^\d\s().+-]/.test(term)) return variants;
  if (digits.length === 11) {
    variants.push(
      digits,
      `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`,
      `${digits.slice(2, 7)}-${digits.slice(7)}`
    );
  } else if (digits.length === 10) {
    variants.push(digits, `${digits.slice(2, 6)}-${digits.slice(6)}`);
  }
  return [...new Set(variants)];
}
