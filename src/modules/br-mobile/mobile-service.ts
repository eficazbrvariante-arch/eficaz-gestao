import { longTransaction } from "@/lib/long-transaction";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { ResellerStatus } from "@/generated/prisma/enums";
import { statusChangeError } from "@/modules/finance/partner-exit";
import { mobileResellerSchema } from "@/lib/validations/br-mobile";
import { getResellerFinancialPosition, resolveItemTransfers } from "@/modules/displays/display-service";
import { round2 } from "@/modules/displays/transfer";
import { mobileCatalogWhere, shippableWhere } from "./mobile-catalog";
import { nextMobileCode } from "./mobile-code";
import { getOpenBalance } from "./mobile-sales-service";

/**
 * BR Mobile — representantes que andam com a mercadoria (motoboys).
 *
 * Reaproveita `Reseller` (pessoa, login, limite) e `Display` (a mochila, com o
 * saldo por produto), sempre com `channel: "MOBILE"`: as telas de Expositores
 * filtram `DISPLAY` e as daqui filtram `MOBILE`, então nenhum valor é somado
 * duas vezes.
 */

type Tx = Prisma.TransactionClient;
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Mercadoria que saiu da loja e ainda não entrou na mochila. */
export const IN_TRANSIT = ["PENDING", "PROBLEM"] as const;

/** Do envio, o que ainda não entrou na mochila: o que ele já contou não está mais a caminho. */
export const missingUnits = (item: { quantity: number; receivedQuantity: number | null }) => item.quantity - (item.receivedQuantity ?? 0);

function toRow(data: ReturnType<typeof mobileResellerSchema.parse>) {
  return {
    ...data,
    photoUrl: data.photoUrl || null, pixKey: data.pixKey || null, notes: data.notes || null,
    motoModel: data.motoModel || null, motoColor: data.motoColor || null, motoPlate: data.motoPlate || null,
  };
}

async function lockTenant(tx: Tx, tenantId: string) {
  // Dois cadastros ao mesmo tempo não pegam o mesmo código nem o mesmo CPF.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`br-mobile:${tenantId}`}))`;
}

async function cpfOwner(tx: Tx, tenantId: string, document: string, exceptId?: string) {
  return tx.reseller.findFirst({
    where: { tenantId, channel: "MOBILE", document, ...(exceptId && { id: { not: exceptId } }) },
    select: { mobileCode: true },
  });
}

/** Cria a pessoa e a mochila dela, com o mesmo código. */
export async function createMobileReseller(tenantId: string, input: unknown): Promise<Result<{ id: string; code: string }>> {
  const parsed = mobileResellerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  return longTransaction(async (tx) => {
    await lockTenant(tx, tenantId);
    const owner = await cpfOwner(tx, tenantId, parsed.data.document);
    if (owner) return { ok: false as const, error: `Este CPF já está no cadastro ${owner.mobileCode}.` };
    const [resellers, displays] = await Promise.all([
      tx.reseller.findMany({ where: { tenantId, mobileCode: { not: null } }, select: { mobileCode: true } }),
      tx.display.findMany({ where: { tenantId, code: { startsWith: "MB-" } }, select: { code: true } }),
    ]);
    const code = nextMobileCode([...resellers.map((r) => r.mobileCode), ...displays.map((d) => d.code)]);
    const reseller = await tx.reseller.create({
      data: {
        tenantId,
        channel: "MOBILE",
        mobileCode: code,
        ...toRow(parsed.data),
        displays: { create: { tenantId, channel: "MOBILE", code, name: "Mochila", status: "INSTALLED", installedAt: new Date() } },
      },
      select: { id: true },
    });
    return { ok: true as const, data: { id: reseller.id, code } };
  });
}

export async function updateMobileReseller(
  tenantId: string,
  id: string,
  input: unknown
): Promise<Result<{ code: string; statusBefore: ResellerStatus; limitBefore: number }>> {
  const parsed = mobileResellerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  return longTransaction(async (tx) => {
    await lockTenant(tx, tenantId);
    const current = await tx.reseller.findFirst({ where: { id, tenantId, channel: "MOBILE" }, select: { mobileCode: true, status: true, creditLimit: true } });
    if (!current) return { ok: false as const, error: "Motoboy não encontrado." };
    const owner = await cpfOwner(tx, tenantId, parsed.data.document, id);
    if (owner) return { ok: false as const, error: `Este CPF já está no cadastro ${owner.mobileCode}.` };
    const blocked = await statusChangeError(tenantId, id, current.status, parsed.data.status, tx);
    if (blocked) return { ok: false as const, error: blocked };
    await tx.reseller.update({ where: { id }, data: toRow(parsed.data) });
    return {
      ok: true as const,
      data: { code: current.mobileCode ?? "", statusBefore: current.status, limitBefore: Number(current.creditLimit ?? 0) },
    };
  });
}

/** Limite do motoboy: o que já está com ele (inclusive a caminho), pelo repasse. */
export async function getMobileLimit(tenantId: string, resellerId: string, client: Tx | typeof prisma = prisma) {
  const position = await getResellerFinancialPosition(tenantId, resellerId, client);
  const transit = await client.mobileShipmentItem.findMany({
    where: { shipment: { tenantId, resellerId, status: { in: [...IN_TRANSIT] } } },
    select: { quantity: true, receivedQuantity: true, transferPrice: true },
  });
  const inTransit = round2(transit.reduce((acc, i) => acc + missingUnits(i) * Number(i.transferPrice), 0));
  // Pix e cartão já caíram na conta da loja: das vendas, só pesa o que ele tem a entregar.
  const { due } = await getOpenBalance(tenantId, resellerId, client);
  const used = round2(position.consigned + Math.max(0, due) + inTransit);
  const limit = position.creditLimit ?? 0;
  return { limit, used, inTransit, backpack: position.consigned, available: round2(Math.max(0, limit - used)) };
}

export async function listMobileResellers(tenantId: string) {
  const [rows, transit] = await Promise.all([
    prisma.reseller.findMany({
      where: { tenantId, channel: "MOBILE" },
      select: {
        id: true, name: true, mobileCode: true, photoUrl: true, addressCity: true, phone: true, status: true,
        mobileCategory: true, portalEnabled: true,
        displays: {
          where: { channel: "MOBILE" },
          select: { items: { where: { quantity: { gt: 0 } }, select: { quantity: true, unitPrice: true } } },
        },
      },
      orderBy: [{ status: "asc" }, { mobileCode: "asc" }],
    }),
    prisma.mobileShipment.findMany({
      where: { tenantId, status: { in: [...IN_TRANSIT] } },
      select: { resellerId: true, status: true, items: { select: { quantity: true, receivedQuantity: true, unitPrice: true } } },
    }),
  ]);
  const totalOf = (items: { quantity: number; unitPrice: unknown }[]) => ({
    units: items.reduce((acc, i) => acc + i.quantity, 0),
    value: round2(items.reduce((acc, i) => acc + i.quantity * Number(i.unitPrice), 0)),
  });
  return rows.map(({ displays, ...row }) => {
    const mine = transit.filter((s) => s.resellerId === row.id);
    return {
      ...row,
      backpack: totalOf(displays.flatMap((d) => d.items)),
      transit: totalOf(mine.flatMap((s) => s.items.map((i) => ({ ...i, quantity: missingUnits(i) })))),
      waiting: mine.filter((s) => s.status === "PENDING").length,
      problems: mine.filter((s) => s.status === "PROBLEM").length,
    };
  });
}

/** O que está na mochila agora, com preço, repasse e ganho por unidade. */
export async function getBackpack(tenantId: string, resellerId: string) {
  const items = await prisma.displayItem.findMany({
    where: { tenantId, quantity: { gt: 0 }, display: { resellerId, channel: "MOBILE" } },
    include: {
      product: { select: { name: true, images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 } } },
    },
    orderBy: { product: { name: "asc" } },
  });
  const transfers = await resolveItemTransfers(prisma, tenantId, resellerId, items);
  return items.map((i) => {
    const price = Number(i.unitPrice);
    const transfer = transfers.get(i.productId) ?? price;
    return {
      productId: i.productId,
      name: i.product.name,
      imageUrl: i.product.images[0]?.url ?? null,
      quantity: i.quantity,
      price,
      transfer,
      gain: round2(price - transfer),
    };
  });
}

// ---------------------------------------------------------------- Catálogo

export async function listCatalogCategories(tenantId: string) {
  const rows = await prisma.category.findMany({
    where: { tenantId },
    select: {
      id: true, name: true, parentId: true, mobileCatalog: true,
      _count: { select: { products: { where: { active: true } } } },
    },
    orderBy: [{ order: "asc" }, { name: "asc" }],
  });
  return rows.map(({ _count, ...c }) => ({ ...c, products: _count.products }));
}

export async function setCatalogCategories(tenantId: string, ids: string[]) {
  await prisma.$transaction([
    prisma.category.updateMany({ where: { tenantId, id: { notIn: ids }, mobileCatalog: true }, data: { mobileCatalog: false } }),
    prisma.category.updateMany({ where: { tenantId, id: { in: ids } }, data: { mobileCatalog: true } }),
  ]);
  return prisma.category.count({ where: { tenantId, mobileCatalog: true } });
}

/** Produtos que a loja pode enviar, já com os preços combinados. Sem estoque também vem, para a busca mostrar o motivo. */
export async function listShippableProducts(tenantId: string, resellerId: string) {
  const products = await prisma.product.findMany({
    where: shippableWhere(tenantId),
    select: {
      id: true, name: true, internalCode: true, barcode: true, salePrice: true, stockQty: true,
      category: { select: { name: true } },
      images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 },
      resellerDefaultPrice: { select: { price: true, transferPrice: true } },
      resellerPrices: { where: { resellerId }, select: { price: true, transferPrice: true } },
    },
    orderBy: { name: "asc" },
  });
  return products.map((p) => {
    const transfer = p.resellerPrices[0]?.transferPrice ?? p.resellerDefaultPrice?.transferPrice ?? null;
    return {
      id: p.id,
      name: p.name,
      code: p.internalCode,
      barcode: p.barcode,
      category: p.category?.name ?? "",
      imageUrl: p.images[0]?.url ?? null,
      stock: Math.max(0, p.stockQty),
      price: Number(p.resellerPrices[0]?.price ?? p.resellerDefaultPrice?.price ?? p.salePrice),
      transfer: transfer === null ? null : Number(transfer),
    };
  });
}
export type ShippableProduct = Awaited<ReturnType<typeof listShippableProducts>>[number];

/** O que ele pode pedir: só nome, foto e se a loja tem agora. Nada de custo nem quantidade da loja. */
export async function listRestockProducts(tenantId: string) {
  const products = await prisma.product.findMany({
    where: mobileCatalogWhere(tenantId),
    select: {
      id: true, name: true, stockQty: true,
      images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 },
    },
    orderBy: { name: "asc" },
  });
  return products.map((p) => ({ id: p.id, name: p.name, imageUrl: p.images[0]?.url ?? null, available: p.stockQty > 0 }));
}
export type RestockProduct = Awaited<ReturnType<typeof listRestockProducts>>[number];
