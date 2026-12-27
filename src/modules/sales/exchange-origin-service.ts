import { prisma } from "@/lib/prisma";
import { resolveExchangeOrigins } from "./exchange-origin";

/** Primeira compra dos itens trocados por defeito de um cliente (ver `exchange-origin.ts`). */
export async function getCustomerExchangeOrigins(tenantId: string, customerId: string) {
  const [defects, creditItems] = await Promise.all([
    prisma.saleItemDefect.findMany({
      where: { tenantId, sale: { customerId } },
      select: {
        saleItemId: true,
        quantity: true,
        reportedAt: true,
        saleItem: { select: { productId: true } },
        sale: { select: { id: true, number: true, createdAt: true } },
      },
    }),
    prisma.saleItem.findMany({
      where: {
        sale: { tenantId, customerId, status: "COMPLETED", payments: { some: { method: "STORE_CREDIT" } } },
      },
      select: { id: true, productId: true, quantity: true, sale: { select: { createdAt: true } } },
    }),
  ]);

  return resolveExchangeOrigins(
    defects.map((d) => ({ ...d, productId: d.saleItem.productId })),
    creditItems.map((i) => ({
      saleItemId: i.id,
      productId: i.productId,
      quantity: i.quantity,
      createdAt: i.sale.createdAt,
    }))
  );
}
