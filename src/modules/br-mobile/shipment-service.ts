import { prisma } from "@/lib/prisma";
import type { MobileShipment, MobileShipmentItem, Prisma } from "@/generated/prisma/client";
import type { MobileShipmentStatus } from "@/generated/prisma/enums";
import { formatBRL } from "@/lib/format";
import { missingResolutionSchema, mobileShipmentSchema, receivedCountSchema, shipmentProblemSchema } from "@/lib/validations/br-mobile";
import { round2 } from "@/modules/displays/transfer";
import { shippableWhere } from "./mobile-catalog";
import { getMobileLimit, missingUnits } from "./mobile-service";

/**
 * Envio de mercadoria para a mochila. O estoque da loja baixa no envio; a
 * mochila só recebe quando o motoboy confirma. Cancelar devolve à loja. Cada
 * passagem é condicional na situação atual: clicar duas vezes, ou loja e
 * motoboy ao mesmo tempo, nunca move a mercadoria duas vezes.
 */

type Actor = { id: string; name: string; tenantId: string };
type Result<T> = { ok: true; data: T } | { ok: false; error: string };

class ShipmentError extends Error {}

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof ShipmentError) return { ok: false, error: error.message };
    throw error;
  }
}

const units = (items: { quantity: number }[]) => items.reduce((acc, i) => acc + i.quantity, 0);

export async function sendShipment(actor: Actor, resellerId: string, input: unknown): Promise<Result<{ id: string; description: string }>> {
  const parsed = mobileShipmentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { items, clientRequestId, restockRequestId } = parsed.data;
  const { tenantId } = actor;

  return run(() =>
    prisma.$transaction(
      async (tx) => {
        // Um envio por vez para o mesmo motoboy: dois juntos não furam o limite.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`br-mobile-ship:${resellerId}`}))`;
        const reseller = await tx.reseller.findFirst({
          where: { id: resellerId, tenantId, channel: "MOBILE" },
          select: { name: true, status: true, mobileCode: true, displays: { where: { channel: "MOBILE" }, select: { id: true }, take: 1 } },
        });
        if (!reseller) throw new ShipmentError("Motoboy não encontrado.");
        const description = `${units(items)} un. para ${reseller.mobileCode} — ${reseller.name}`;

        const repeated = await tx.mobileShipment.findUnique({
          where: { tenantId_clientRequestId: { tenantId, clientRequestId } },
          select: { id: true, resellerId: true },
        });
        if (repeated) {
          if (repeated.resellerId !== resellerId) throw new ShipmentError("Envio inválido. Atualize a tela.");
          return { id: repeated.id, description };
        }
        if (reseller.status !== "ACTIVE") throw new ShipmentError("Este motoboy está inativo.");
        const displayId = reseller.displays[0]?.id;
        if (!displayId) throw new ShipmentError("Este motoboy está sem mochila no sistema.");

        const value = round2(items.reduce((acc, i) => acc + i.quantity * i.transferPrice, 0));
        const { available } = await getMobileLimit(tenantId, resellerId, tx);
        if (value > available) {
          throw new ShipmentError(`O envio soma ${formatBRL(value)} de repasse e o limite livre é ${formatBRL(available)}.`);
        }

        const products = new Map(
          (
            await tx.product.findMany({
              where: { ...shippableWhere(tenantId), id: { in: items.map((i) => i.productId) } },
              select: { id: true, name: true, stockQty: true },
            })
          ).map((p) => [p.id, p])
        );
        // Sempre na mesma ordem, para dois envios simultâneos não se travarem.
        for (const item of [...items].sort((a, b) => a.productId.localeCompare(b.productId))) {
          const product = products.get(item.productId);
          if (!product) throw new ShipmentError("Um dos produtos não está mais ativo na loja. Atualize a página.");
          const updated = await tx.product.updateMany({
            where: { id: product.id, tenantId, stockQty: { gte: item.quantity } },
            data: { stockQty: { decrement: item.quantity } },
          });
          if (updated.count === 0) {
            throw new ShipmentError(`Estoque insuficiente de ${product.name}: a loja tem ${product.stockQty} un.`);
          }
          // O combinado fica guardado para o próximo envio.
          const prices = { price: item.unitPrice, transferPrice: item.transferPrice };
          await tx.resellerProductPrice.upsert({
            where: { resellerId_productId: { resellerId, productId: product.id } },
            create: { tenantId, resellerId, productId: product.id, ...prices },
            update: prices,
          });
        }
        await tx.stockMovement.createMany({
          data: items.map((i) => ({
            tenantId, productId: i.productId, type: "OUT" as const, quantity: i.quantity,
            reason: `Envio para a mochila ${reseller.mobileCode}`, userId: actor.id,
          })),
        });
        const shipment = await tx.mobileShipment.create({
          data: { tenantId, resellerId, displayId, clientRequestId, createdById: actor.id, createdByName: actor.name, items: { create: items } },
          select: { id: true },
        });
        if (restockRequestId) {
          await tx.restockRequest.updateMany({
            where: { id: restockRequestId, tenantId, resellerId, status: { in: ["OPEN", "PARTIAL"] } },
            data: { status: "DONE", handledAt: new Date(), handledById: actor.id },
          });
        }
        return { id: shipment.id, description };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/** Entra na mochila, com o preço e o repasse combinados no envio. */
async function putInBackpack(
  tx: Prisma.TransactionClient,
  { tenantId, displayId }: Pick<MobileShipment, "tenantId" | "displayId">,
  items: Pick<MobileShipmentItem, "productId" | "quantity" | "unitPrice" | "transferPrice">[]
) {
  for (const { productId, quantity, unitPrice, transferPrice } of items) {
    await tx.displayItem.upsert({
      where: { displayId_productId: { displayId, productId } },
      create: { tenantId, displayId, productId, quantity, unitPrice, transferPrice },
      update: { quantity: { increment: quantity }, unitPrice, transferPrice },
    });
  }
  await tx.displayMovement.createMany({
    data: items.map((i) => ({
      tenantId, displayId, productId: i.productId, type: "LOAD" as const, quantity: i.quantity,
      unitPrice: i.unitPrice, transferPrice: i.transferPrice,
    })),
  });
}

/** O motoboy confirma: a mercadoria entra na mochila. */
export async function confirmShipment(tenantId: string, resellerId: string, shipmentId: string): Promise<Result<{ units: number }>> {
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const moved = await tx.mobileShipment.updateMany({
          where: { id: shipmentId, tenantId, resellerId, status: "PENDING" },
          data: { status: "RECEIVED", receivedAt: new Date() },
        });
        if (moved.count === 0) throw new ShipmentError("Este envio já foi confirmado ou cancelado. Atualize a tela.");
        const shipment = await tx.mobileShipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { items: true } });
        await putInBackpack(tx, shipment, shipment.items);
        return { units: units(shipment.items) };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/**
 * Veio diferente. Com a contagem, o que chegou entra na mochila e só o que
 * faltou fica parado, no nome da loja, até ela resolver (`resolveMissing`).
 * Sem contagem, o envio inteiro espera a loja cancelar e refazer.
 */
export async function reportShipmentProblem(
  tenantId: string,
  resellerId: string,
  shipmentId: string,
  note: unknown,
  received?: unknown
): Promise<Result<{ missing: number }>> {
  const parsed = shipmentProblemSchema.safeParse(note);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Escreva o que veio diferente" };
  const counts = received === undefined ? null : receivedCountSchema.safeParse(received);
  if (counts && !counts.success) return { ok: false, error: "Confira a quantidade que chegou de cada produto." };
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const now = new Date();
        const moved = await tx.mobileShipment.updateMany({
          where: { id: shipmentId, tenantId, resellerId, status: "PENDING" },
          data: { status: "PROBLEM", problemAt: now, problemNote: parsed.data, ...(counts && { receivedAt: now }) },
        });
        if (moved.count === 0) throw new ShipmentError("Este envio já foi confirmado ou cancelado. Atualize a tela.");
        const shipment = await tx.mobileShipment.findUniqueOrThrow({ where: { id: shipmentId }, include: { items: true } });
        if (!counts) return { missing: units(shipment.items) };
        const arrived = shipment.items.map((i) => ({ ...i, receivedQuantity: counts.data[i.productId] ?? -1 }));
        if (arrived.some((i) => i.receivedQuantity < 0 || i.receivedQuantity > i.quantity)) {
          throw new ShipmentError("Confira a quantidade que chegou de cada produto.");
        }
        const missing = arrived.reduce((acc, i) => acc + missingUnits(i), 0);
        if (missing === 0) throw new ShipmentError("Você marcou que chegou tudo. Diminua o que faltou ou veio estragado, ou confirme o envio.");
        for (const i of arrived) {
          await tx.mobileShipmentItem.update({ where: { id: i.id }, data: { receivedQuantity: i.receivedQuantity } });
        }
        await putInBackpack(
          tx,
          shipment,
          arrived.filter((i) => i.receivedQuantity > 0).map((i) => ({ ...i, quantity: i.receivedQuantity }))
        );
        return { missing };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/** A loja decide o que faltou: estava na loja (volta ao estoque) ou é perda da loja. Nunca vira cobrança sozinha. */
export async function resolveMissing(
  actor: Actor,
  shipmentId: string,
  input: unknown
): Promise<Result<{ resellerId: string; description: string }>> {
  const parsed = missingResolutionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { resolution, note } = parsed.data;
  const { tenantId } = actor;
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const moved = await tx.mobileShipment.updateMany({
          where: { id: shipmentId, tenantId, status: "PROBLEM", resolvedAt: null, items: { some: { receivedQuantity: { not: null } } } },
          data: { status: "RECEIVED", missingResolution: resolution, missingNote: note, resolvedAt: new Date(), resolvedByName: actor.name },
        });
        if (moved.count === 0) throw new ShipmentError("Esta falta já foi resolvida. Atualize a tela.");
        const shipment = await tx.mobileShipment.findUniqueOrThrow({
          where: { id: shipmentId },
          include: { items: { orderBy: { productId: "asc" } }, reseller: { select: { mobileCode: true, name: true } } },
        });
        const missing = shipment.items.map((i) => ({ productId: i.productId, quantity: missingUnits(i) })).filter((i) => i.quantity > 0);
        const { mobileCode, name } = shipment.reseller;
        if (resolution === "STOCK") {
          for (const i of missing) {
            await tx.product.update({ where: { id: i.productId }, data: { stockQty: { increment: i.quantity } } });
          }
          await tx.stockMovement.createMany({
            data: missing.map((i) => ({
              tenantId, productId: i.productId, type: "IN" as const, quantity: i.quantity,
              reason: `Faltou no envio para a mochila ${mobileCode}`, userId: actor.id,
            })),
          });
        }
        return {
          resellerId: shipment.resellerId,
          description: `${units(missing)} un. que faltaram para ${mobileCode} — ${name}: ${
            resolution === "STOCK" ? "voltaram ao estoque da loja" : "perda da loja"
          }`,
        };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/** A loja cancela o que ainda não entrou na mochila: volta tudo ao estoque. */
export async function cancelShipment(actor: Actor, shipmentId: string): Promise<Result<{ resellerId: string; description: string }>> {
  const { tenantId } = actor;
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const moved = await tx.mobileShipment.updateMany({
          where: { id: shipmentId, tenantId, status: { in: ["PENDING", "PROBLEM"] }, items: { every: { receivedQuantity: null } } },
          data: { status: "CANCELED", canceledAt: new Date(), canceledByName: actor.name },
        });
        if (moved.count === 0) throw new ShipmentError("O motoboy já recebeu este envio, ou ele já foi cancelado. Atualize a tela.");
        const shipment = await tx.mobileShipment.findUniqueOrThrow({
          where: { id: shipmentId },
          include: { items: { orderBy: { productId: "asc" } }, reseller: { select: { mobileCode: true, name: true } } },
        });
        for (const i of shipment.items) {
          await tx.product.update({ where: { id: i.productId }, data: { stockQty: { increment: i.quantity } } });
        }
        const { mobileCode, name } = shipment.reseller;
        await tx.stockMovement.createMany({
          data: shipment.items.map((i) => ({
            tenantId, productId: i.productId, type: "IN" as const, quantity: i.quantity,
            reason: `Envio cancelado para a mochila ${mobileCode}`, userId: actor.id,
          })),
        });
        return { resellerId: shipment.resellerId, description: `${units(shipment.items)} un. de ${mobileCode} — ${name}` };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

export async function listShipments(tenantId: string, resellerId: string, options: { status?: MobileShipmentStatus[]; take?: number } = {}) {
  const rows = await prisma.mobileShipment.findMany({
    where: { tenantId, resellerId, ...(options.status && { status: { in: options.status } }) },
    orderBy: { createdAt: "desc" },
    take: options.take ?? 20,
    include: { items: { include: { product: { select: { name: true } } } } },
  });
  return rows.map((s) => ({
    id: s.id,
    status: s.status,
    createdAt: s.createdAt,
    createdByName: s.createdByName,
    receivedAt: s.receivedAt,
    problemNote: s.problemNote,
    canceledAt: s.canceledAt,
    units: units(s.items),
    /** Ele contou e faltou: a loja ainda precisa resolver. */
    counted: s.items.some((i) => i.receivedQuantity !== null),
    missing: s.items.reduce((acc, i) => acc + missingUnits(i), 0),
    resolution: s.resolvedAt && { kind: s.missingResolution, note: s.missingNote, by: s.resolvedByName, at: s.resolvedAt },
    items: s.items
      .map((i) => ({
        received: i.receivedQuantity,
        productId: i.productId, name: i.product.name, quantity: i.quantity, price: Number(i.unitPrice),
        gain: round2(Number(i.unitPrice) - Number(i.transferPrice)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
  }));
}
export type ShipmentView = Awaited<ReturnType<typeof listShipments>>[number];
