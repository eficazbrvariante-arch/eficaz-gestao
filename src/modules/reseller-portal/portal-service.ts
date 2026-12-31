import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { normalizeUsername } from "@/lib/validations/customer-auth";
import { NO_NEW_GOODS,
  getResellerFinancialPosition,
  listPricedProducts,
  suggestedResellerPrice,
  suggestedTransferPrice,
} from "@/modules/displays/display-service";
import { resolveTransferPrice, unitGain } from "@/modules/displays/transfer";
import { revokeAllResellerSessions } from "./portal-session";

/** Mesmo custo da senha de cliente da loja (`customer-service.ts`). */
const PASSWORD_COST = 12;
const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_USERNAME = 5;
const MAX_ATTEMPTS_PER_IP = 20;

/** PIN tem poucas combinações: custo menor, mas bloqueio depois de 5 erros. */
const PIN_COST = 10;
const MAX_PIN_ATTEMPTS = 5;
const pinAttemptKey = (resellerId: string) => `pin:${resellerId}`;

// ---------------------------------------------------------------- Acesso (lado da loja)

/**
 * Cria/atualiza o acesso do revendedor ao portal. `password` vazio mantém a
 * senha atual (só permitido se já houver uma). Trocar a senha ou desligar o
 * acesso derruba as sessões abertas.
 */
export async function setResellerPortalAccess(
  tenantId: string,
  resellerId: string,
  input: { username: string; password?: string; enabled: boolean }
) {
  const reseller = await prisma.reseller.findFirst({
    where: { id: resellerId, tenantId },
    select: { id: true, portalPasswordHash: true },
  });
  if (!reseller) return { ok: false, error: "Revendedor não encontrado." } as const;

  const username = normalizeUsername(input.username);
  const taken = await prisma.reseller.findFirst({
    where: { portalUsername: username, id: { not: reseller.id } },
    select: { id: true },
  });
  if (taken) return { ok: false, error: `O usuário "${username}" já está em uso. Escolha outro.` } as const;

  if (!input.password && !reseller.portalPasswordHash) {
    return { ok: false, error: "Defina uma senha para o primeiro acesso." } as const;
  }

  await prisma.reseller.update({
    where: { id: reseller.id },
    data: {
      portalUsername: username,
      portalEnabled: input.enabled,
      ...(input.password && { portalPasswordHash: await bcrypt.hash(input.password, PASSWORD_COST) }),
    },
  });
  if (input.password || !input.enabled) await revokeAllResellerSessions(reseller.id);
  return { ok: true, username } as const;
}

// ---------------------------------------------------------------- Login

/** `null` para qualquer falha — nunca revela se o usuário existe. */
export async function authenticateReseller(usernameRaw: string, password: string, ipAddress: string | null) {
  const username = normalizeUsername(usernameRaw);
  const cutoff = new Date(Date.now() - LOGIN_ATTEMPT_WINDOW_MS);

  async function fail() {
    await prisma.resellerLoginAttempt.create({ data: { username, ipAddress } });
    return null;
  }

  const [byUsername, byIp] = await Promise.all([
    prisma.resellerLoginAttempt.count({ where: { username, createdAt: { gte: cutoff } } }),
    ipAddress
      ? prisma.resellerLoginAttempt.count({ where: { ipAddress, createdAt: { gte: cutoff } } })
      : Promise.resolve(0),
  ]);
  if (byUsername >= MAX_ATTEMPTS_PER_USERNAME || byIp >= MAX_ATTEMPTS_PER_IP) return fail();

  const reseller = await prisma.reseller.findUnique({
    where: { portalUsername: username },
    select: { id: true, tenantId: true, portalPasswordHash: true, portalEnabled: true, status: true },
  });
  if (!reseller || !reseller.portalPasswordHash || !reseller.portalEnabled || reseller.status === "INACTIVE") {
    return fail();
  }
  if (!(await bcrypt.compare(password, reseller.portalPasswordHash))) return fail();

  await prisma.reseller.update({ where: { id: reseller.id }, data: { portalLastLoginAt: new Date() } });
  return { resellerId: reseller.id, tenantId: reseller.tenantId };
}

/** Troca de senha feita pelo próprio representante (exige a senha atual). */
export async function changeResellerPassword(resellerId: string, currentPassword: string, newPassword: string) {
  const reseller = await prisma.reseller.findUnique({
    where: { id: resellerId },
    select: { portalPasswordHash: true },
  });
  if (!reseller?.portalPasswordHash || !(await bcrypt.compare(currentPassword, reseller.portalPasswordHash))) {
    return { ok: false, error: "Senha atual incorreta." } as const;
  }
  await prisma.reseller.update({
    where: { id: resellerId },
    data: { portalPasswordHash: await bcrypt.hash(newPassword, PASSWORD_COST) },
  });
  return { ok: true } as const;
}

// ---------------------------------------------------------------- PIN do administrativo

/** Loja cria/troca o PIN (e zera os erros, se estava bloqueado). */
export async function setResellerPin(tenantId: string, resellerId: string, pin: string) {
  const reseller = await prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { id: true } });
  if (!reseller) return { ok: false, error: "Revendedor não encontrado." } as const;
  await prisma.reseller.update({
    where: { id: reseller.id },
    data: { portalPinHash: await bcrypt.hash(pin, PIN_COST) },
  });
  await prisma.resellerLoginAttempt.deleteMany({ where: { username: pinAttemptKey(reseller.id) } });
  return { ok: true } as const;
}

/** Erros de PIN recentes (para bloquear depois de 5). */
async function pinLocked(resellerId: string) {
  const cutoff = new Date(Date.now() - LOGIN_ATTEMPT_WINDOW_MS);
  const failures = await prisma.resellerLoginAttempt.count({
    where: { username: pinAttemptKey(resellerId), createdAt: { gte: cutoff } },
  });
  return failures >= MAX_PIN_ATTEMPTS;
}

const LOCKED_MESSAGE = "Muitas tentativas erradas. Espere 15 minutos e tente de novo.";

/** Confere o PIN no servidor. Erro conta para o bloqueio. */
export async function verifyResellerPin(resellerId: string, pin: string) {
  if (await pinLocked(resellerId)) return { ok: false, error: LOCKED_MESSAGE } as const;
  const reseller = await prisma.reseller.findUnique({ where: { id: resellerId }, select: { portalPinHash: true } });
  if (!reseller?.portalPinHash) return { ok: false, error: "Você ainda não criou o PIN." } as const;
  if (!(await bcrypt.compare(pin, reseller.portalPinHash))) {
    await prisma.resellerLoginAttempt.create({ data: { username: pinAttemptKey(resellerId), ipAddress: null } });
    return {
      ok: false,
      error: "PIN incorreto. Depois de 5 erros, o administrativo fica bloqueado por 15 minutos.",
    } as const;
  }
  return { ok: true } as const;
}

/**
 * Revendedor cria o primeiro PIN (confirmando com a senha do portal) ou troca
 * (confirmando com o PIN atual).
 */
export async function changeResellerPinBySelf(
  resellerId: string,
  input: { password?: string; currentPin?: string; newPin: string }
) {
  const reseller = await prisma.reseller.findUnique({
    where: { id: resellerId },
    select: { portalPinHash: true, portalPasswordHash: true },
  });
  if (!reseller) return { ok: false, error: "Revendedor não encontrado." } as const;
  if (reseller.portalPinHash) {
    const check = await verifyResellerPin(resellerId, input.currentPin ?? "");
    if (!check.ok) return check;
  } else {
    if (await pinLocked(resellerId)) return { ok: false, error: LOCKED_MESSAGE } as const;
    if (!reseller.portalPasswordHash || !(await bcrypt.compare(input.password ?? "", reseller.portalPasswordHash))) {
      await prisma.resellerLoginAttempt.create({ data: { username: pinAttemptKey(resellerId), ipAddress: null } });
      return { ok: false, error: "Senha do portal incorreta." } as const;
    }
  }
  await prisma.reseller.update({
    where: { id: resellerId },
    data: { portalPinHash: await bcrypt.hash(input.newPin, PIN_COST) },
  });
  return { ok: true } as const;
}

// ---------------------------------------------------------------- Catálogo para reposição

export type PortalCatalogItem = {
  id: string;
  name: string;
  /** Preço de venda ao consumidor combinado. */
  price: number;
  /** Repasse à loja por unidade. */
  transferPrice: number;
  /** Ganho do revendedor por unidade. */
  gain: number;
  imageUrl: string | null;
  available: boolean;
};

/** Catálogo da loja com preço de venda, repasse e ganho combinados com este revendedor. */
export async function getPortalCatalog(tenantId: string, resellerId: string): Promise<PortalCatalogItem[]> {
  const priced = await listPricedProducts(tenantId, { resellerId });

  return priced
    .filter((p) => p.salePrice > 0)
    .map((p) => {
      const price = suggestedResellerPrice(p);
      const transferPrice = resolveTransferPrice({ unitPrice: price, resellerTransfer: suggestedTransferPrice(p) });
      return {
        id: p.id,
        name: p.name,
        price,
        transferPrice,
        gain: unitGain(price, transferPrice),
        imageUrl: p.imageUrl,
        available: p.stockQty > 0,
      };
    });
}

export async function createRestockRequest(
  tenantId: string,
  resellerId: string,
  input: { displayId?: string | null; notes?: string | null; items: { productId: string; quantity: number }[] }
) {
  const items = input.items.filter((i) => Number.isInteger(i.quantity) && i.quantity > 0);
  if (items.length === 0) return { ok: false, error: "Escolha pelo menos um produto." } as const;
  if (items.length > 100) return { ok: false, error: "Pedido grande demais." } as const;

  const reseller = await prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { status: true } });
  if (!reseller || NO_NEW_GOODS.includes(reseller.status)) {
    return { ok: false, error: "Seu cadastro não está recebendo mercadoria nova agora. Fale com a Eficaz BR." } as const;
  }
  // Bloqueio configurado pela loja (acerto vencido / limite de crédito).
  const position = await getResellerFinancialPosition(tenantId, resellerId);
  if (position.restockBlockedReason) {
    return {
      ok: false,
      error: `Pedido de reposição bloqueado: ${position.restockBlockedReason}. Fale com a Eficaz BR para regularizar.`,
    } as const;
  }

  if (input.displayId) {
    const display = await prisma.display.findFirst({
      where: { id: input.displayId, tenantId, resellerId },
      select: { id: true },
    });
    if (!display) return { ok: false, error: "Expositor não encontrado." } as const;
  }

  const catalog = await getPortalCatalog(tenantId, resellerId);
  const byId = new Map(catalog.map((p) => [p.id, p]));
  if (items.some((i) => !byId.has(i.productId))) {
    return { ok: false, error: "Um dos produtos não está mais disponível." } as const;
  }

  const request = await prisma.restockRequest.create({
    data: {
      tenantId,
      resellerId,
      displayId: input.displayId || null,
      notes: input.notes?.trim() || null,
      items: {
        create: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          unitPrice: byId.get(i.productId)!.price,
        })),
      },
    },
  });
  return { ok: true, requestId: request.id } as const;
}

// ---------------------------------------------------------------- Pedidos (lado da loja)

export async function listRestockRequests(
  tenantId: string,
  where: { resellerId?: string; status?: "OPEN" | "PARTIAL" | "DONE" | "CANCELED" } = {}
) {
  const requests = await prisma.restockRequest.findMany({
    where: { tenantId, reseller: { channel: "DISPLAY" }, ...where },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      reseller: { select: { id: true, name: true } },
      display: { select: { id: true, code: true } },
      handledBy: { select: { name: true } },
      items: { include: { product: { select: { name: true, stockQty: true } } } },
    },
  });
  return requests.map((r) => ({
    id: r.id,
    createdAt: r.createdAt,
    status: r.status,
    notes: r.notes,
    reseller: r.reseller,
    display: r.display,
    handledAt: r.handledAt,
    handledBy: r.handledBy?.name ?? null,
    items: r.items.map((i) => ({
      productId: i.productId,
      name: i.product.name,
      quantity: i.quantity,
      fulfilledQuantity: i.fulfilledQuantity,
      unitPrice: Number(i.unitPrice),
      stockQty: i.product.stockQty,
    })),
  }));
}

export async function setRestockRequestStatus(
  tenantId: string,
  requestId: string,
  status: "DONE" | "CANCELED",
  userId: string
) {
  // Parcial também pode ser encerrado (atendido do jeito que ficou) ou cancelado o resto.
  const updated = await prisma.restockRequest.updateMany({
    where: { id: requestId, tenantId, status: { in: ["OPEN", "PARTIAL"] } },
    data: { status, handledAt: new Date(), handledById: userId },
  });
  if (updated.count === 0) return { ok: false, error: "Pedido não encontrado ou já tratado." } as const;
  return { ok: true } as const;
}
