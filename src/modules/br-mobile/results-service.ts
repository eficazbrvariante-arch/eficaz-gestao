import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { getMachineRates } from "@/modules/finance/machine-rates";
import { missingUnits } from "./mobile-service";
import { computeMobileResults, costOrCurrent } from "./results";

export type ResultFilters = { resellerId?: string; city?: string; productId?: string };

/** Resultado do BR Mobile no período [start, end). Usa custo: só o Administrador. */
export async function getMobileResults(tenantId: string, range: { start: Date; end: Date }, filters: ResultFilters = {}) {
  const reseller = {
    channel: "MOBILE",
    ...(filters.resellerId && { id: filters.resellerId }),
    ...(filters.city && { addressCity: filters.city }),
  } satisfies Prisma.ResellerWhereInput;
  const createdAt = { gte: range.start, lt: range.end };
  const product = filters.productId ? { productId: filters.productId } : {};
  const [items, losses, missing, rates, people] = await Promise.all([
    prisma.resellerSaleItem.findMany({
      where: { ...product, sale: { tenantId, status: "COMPLETED", createdAt, reseller } },
      select: {
        saleId: true, productId: true, quantity: true, unitPrice: true, transferPrice: true, costPrice: true,
        product: { select: { name: true, costPrice: true } }, sale: { select: { resellerId: true, paymentMethod: true } },
      },
    }),
    prisma.displayOccurrence.findMany({
      where: { tenantId, createdAt, ...product, display: { channel: "MOBILE", reseller } },
      select: { quantity: true, costPrice: true, chargedAmount: true, product: { select: { costPrice: true } } },
    }),
    // Faltou no envio e a loja assumiu a perda.
    prisma.mobileShipmentItem.findMany({
      where: { ...product, shipment: { tenantId, missingResolution: "LOSS", resolvedAt: createdAt, reseller } },
      select: { quantity: true, receivedQuantity: true, product: { select: { costPrice: true } } },
    }),
    getMachineRates(tenantId),
    prisma.reseller.findMany({ where: { tenantId, ...reseller }, select: { id: true, name: true, mobileCode: true, photoUrl: true } }),
  ]);
  const results = computeMobileResults(
    items.map((i) => ({
      saleId: i.saleId, resellerId: i.sale.resellerId, productId: i.productId, productName: i.product.name, quantity: i.quantity,
      unitPrice: Number(i.unitPrice), transferPrice: Number(i.transferPrice), costPrice: costOrCurrent(i.costPrice, i.product.costPrice),
      paymentMethod: i.sale.paymentMethod,
    })),
    [
      ...losses.map((l) => ({ quantity: l.quantity, costPrice: costOrCurrent(l.costPrice, l.product.costPrice), charged: Number(l.chargedAmount) })),
      ...missing.map((i) => ({ quantity: missingUnits(i), costPrice: Number(i.product.costPrice), charged: 0 })),
    ],
    rates
  );
  const byId = new Map(people.map((p) => [p.id, p]));
  return {
    ...results,
    resellers: results.resellers.map((r) => ({
      ...r, name: byId.get(r.resellerId)?.name ?? "", code: byId.get(r.resellerId)?.mobileCode ?? "", photoUrl: byId.get(r.resellerId)?.photoUrl ?? null,
    })),
  };
}

/** Opções dos filtros: motoboys, cidades onde rodam e produtos que já venderam. */
export async function getMobileFilterOptions(tenantId: string) {
  const [people, products] = await Promise.all([
    prisma.reseller.findMany({
      where: { tenantId, channel: "MOBILE" },
      select: { id: true, name: true, addressCity: true },
      orderBy: { name: "asc" },
    }),
    prisma.product.findMany({
      where: { tenantId, resellerSaleItems: { some: { sale: { reseller: { channel: "MOBILE" } } } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const cities = [...new Set(people.flatMap((p) => (p.addressCity ? [p.addressCity] : [])))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  return { people: people.map(({ id, name }) => ({ id, name })), cities, products };
}

/** Pix e cartão já achados na maquininha no período: caem na conta da loja, fora do caixa em dinheiro. */
export async function getMachineTotals(tenantId: string, range: { start: Date; end: Date }) {
  const sum = async (checked: boolean) => {
    const { _sum } = await prisma.resellerSale.aggregate({
      where: {
        tenantId, reseller: { channel: "MOBILE" }, status: "COMPLETED", paymentMethod: { not: "CASH" },
        createdAt: { gte: range.start, lt: range.end }, machineCheckedAt: checked ? { not: null } : null,
      },
      _sum: { total: true },
    });
    return Number(_sum.total ?? 0);
  };
  const [checked, unchecked] = await Promise.all([sum(true), sum(false)]);
  return { checked, unchecked };
}
