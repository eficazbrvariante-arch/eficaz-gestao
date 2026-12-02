import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { normalizeUsername } from "@/lib/validations/customer-auth";
import {
  listPricedProducts,
  resolveDisplayCommissionRules,
  suggestedResellerPrice,
} from "@/modules/displays/display-service";
import { formatCommissionRule, resellerGeneralRule, resolveCommissionRule } from "@/modules/displays/commission";
import { revokeAllResellerSessions } from "./portal-session";

/** Mesmo custo da senha de cliente da loja (`customer-service.ts`). */
const PASSWORD_COST = 12;
const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_USERNAME = 5;
const MAX_ATTEMPTS_PER_IP = 20;

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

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

// ---------------------------------------------------------------- Dados do portal

/**
 * Tudo que o representante vê no painel. Só o preço combinado com ele —
 * nunca custo nem preço da loja.
 */
const RESELLER_COMMISSION_SELECT = {
  id: true,
  commissionType: true,
  commissionPercent: true,
  commissionFixed: true,
} as const;

export async function getPortalOverview(tenantId: string, resellerId: string) {
  const [reseller, displays, settlements, requests] = await Promise.all([
    prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: RESELLER_COMMISSION_SELECT }),
    prisma.display.findMany({
      where: { tenantId, resellerId, status: { not: "RETIRED" } },
      include: {
        items: {
          where: { quantity: { gt: 0 } },
          include: { product: { select: { name: true } } },
          orderBy: { product: { name: "asc" } },
        },
      },
      orderBy: { code: "asc" },
    }),
    prisma.displaySettlement.findMany({
      where: { tenantId, resellerId },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { display: { select: { code: true } } },
    }),
    prisma.restockRequest.findMany({
      where: { tenantId, resellerId },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { items: { include: { product: { select: { name: true } } } } },
    }),
  ]);

  // Comissão que vale hoje para cada produto nos expositores dele (a mesma do acerto).
  const commissionRules = await resolveDisplayCommissionRules(
    tenantId,
    reseller,
    [...new Set(displays.flatMap((d) => d.items.map((i) => i.productId)))]
  );
  const displayRows = displays.map((d) => {
    const items = d.items.map((i) => {
      const rule = commissionRules.get(i.productId)?.rule;
      return {
        productId: i.productId,
        name: i.product.name,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        commissionLabel: rule ? formatCommissionRule(rule) : "—",
      };
    });
    return {
      id: d.id,
      code: d.code,
      location: d.location,
      items,
      units: items.reduce((acc, i) => acc + i.quantity, 0),
      value: round2(items.reduce((acc, i) => acc + i.quantity * i.unitPrice, 0)),
    };
  });

  const pending = settlements.filter((s) => !s.paidAt);
  return {
    displays: displayRows,
    settlements: settlements.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      displayCode: s.display.code,
      itemsSold: s.itemsSold,
      netAmount: Number(s.netAmount),
      paidAt: s.paidAt,
      paymentMethod: s.paymentMethod,
    })),
    pendingAmount: round2(pending.reduce((acc, s) => acc + Number(s.netAmount), 0)),
    requests: requests.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      status: r.status,
      notes: r.notes,
      items: r.items.map((i) => ({ name: i.product.name, quantity: i.quantity })),
    })),
  };
}

export type PortalCatalogItem = {
  id: string;
  name: string;
  price: number;
  /** Comissão do revendedor neste produto: "20%" ou "R$ 5,00/un.". */
  commissionLabel: string;
  imageUrl: string | null;
  available: boolean;
};

/** Catálogo com o preço que a loja cobra deste revendedor. */
export async function getPortalCatalog(tenantId: string, resellerId: string): Promise<PortalCatalogItem[]> {
  const [reseller, priced, images] = await Promise.all([
    prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: RESELLER_COMMISSION_SELECT }),
    listPricedProducts(tenantId, { resellerId }),
    prisma.productImage.findMany({
      where: { product: { tenantId, active: true } },
      select: { productId: true, url: true, order: true },
      orderBy: { order: "asc" },
    }),
  ]);
  const firstImage = new Map<string, string>();
  for (const img of images) if (!firstImage.has(img.productId)) firstImage.set(img.productId, img.url);
  const generalRule = resellerGeneralRule(reseller);

  return priced
    .filter((p) => p.salePrice > 0)
    .map((p) => ({
      id: p.id,
      name: p.name,
      price: suggestedResellerPrice(p),
      commissionLabel: formatCommissionRule(
        resolveCommissionRule({
          resellerProduct: p.resellerCommission,
          defaultProduct: p.defaultCommission,
          reseller: generalRule,
        }).rule
      ),
      imageUrl: firstImage.get(p.id) ?? null,
      available: p.stockQty > 0,
    }));
}

export async function createRestockRequest(
  tenantId: string,
  resellerId: string,
  input: { displayId?: string | null; notes?: string | null; items: { productId: string; quantity: number }[] }
) {
  const items = input.items.filter((i) => Number.isInteger(i.quantity) && i.quantity > 0);
  if (items.length === 0) return { ok: false, error: "Escolha pelo menos um produto." } as const;
  if (items.length > 100) return { ok: false, error: "Pedido grande demais." } as const;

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
  where: { resellerId?: string; status?: "OPEN" | "DONE" | "CANCELED" } = {}
) {
  const requests = await prisma.restockRequest.findMany({
    where: { tenantId, ...where },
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
  const updated = await prisma.restockRequest.updateMany({
    where: { id: requestId, tenantId, status: "OPEN" },
    data: { status, handledAt: new Date(), handledById: userId },
  });
  if (updated.count === 0) return { ok: false, error: "Pedido não encontrado ou já tratado." } as const;
  return { ok: true } as const;
}
