import type { Prisma } from "@/generated/prisma/client";

/** Produto entra se a categoria dele, ou a categoria acima dela, está marcada. */
export function mobileCatalogWhere(tenantId: string) {
  return {
    tenantId,
    active: true,
    category: { OR: [{ mobileCatalog: true }, { parent: { mobileCatalog: true } }] },
  } satisfies Prisma.ProductWhereInput;
}
