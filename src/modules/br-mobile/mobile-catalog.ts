import type { Prisma } from "@/generated/prisma/client";

/**
 * O que a loja pode enviar: qualquer produto ativo, com ou sem categoria
 * (decisão do dono, 01/01/2027). O catálogo abaixo vale só para o que o
 * motoboy pode pedir na Reposição.
 */
export function shippableWhere(tenantId: string) {
  return { tenantId, active: true } satisfies Prisma.ProductWhereInput;
}

/** Produto entra se a categoria dele, ou a categoria acima dela, está marcada. */
export function mobileCatalogWhere(tenantId: string) {
  return {
    tenantId,
    active: true,
    category: { OR: [{ mobileCatalog: true }, { parent: { mobileCatalog: true } }] },
  } satisfies Prisma.ProductWhereInput;
}
