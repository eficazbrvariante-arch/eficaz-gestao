"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays } from "@/lib/permissions";
import {
  commissionRuleSchema,
  displaySchema,
  portalAccessSchema,
  resellerPriceSchema,
  resellerSchema,
  settlementPaymentSchema,
  type DisplayInput,
  type DisplaySettlementInput,
  type PortalAccessInput,
  type ResellerInput,
} from "@/lib/validations/display";
import { recordAudit } from "@/modules/audit/audit-service";
import {
  loadDisplay,
  receiveSettlement,
  returnFromDisplay,
  setDefaultResellerCommission,
  setDefaultResellerPrice,
  setResellerProductCommission,
  setResellerProductPrice,
  settleDisplay,
  updateDisplayItemPrice,
} from "@/modules/displays/display-service";
import {
  setResellerPortalAccess,
  setRestockRequestStatus,
} from "@/modules/reseller-portal/portal-service";

type ActionResult = { error?: string; success?: string };

async function requireDisplayManager() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return null;
  return user;
}

const NO_PERMISSION = { error: "Seu perfil não tem permissão para gerenciar expositores." };

function revalidateDisplays(displayId?: string) {
  revalidatePath("/expositores");
  revalidatePath("/expositores/revendedores");
  if (displayId) revalidatePath(`/expositores/${displayId}`);
}

// ---------------------------------------------------------------- Revendedores

function normalizeReseller(data: ReturnType<typeof resellerSchema.parse>) {
  return {
    name: data.name,
    document: data.document || null,
    contactName: data.contactName || null,
    phone: data.phone || null,
    email: data.email || null,
    addressStreet: data.addressStreet || null,
    addressCity: data.addressCity || null,
    commissionPercent: data.commissionPercent,
    commissionType: data.commissionType,
    commissionFixed: data.commissionFixed,
    status: data.status,
    notes: data.notes || null,
  };
}

export async function createResellerAction(input: ResellerInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const reseller = await prisma.reseller.create({
    data: { tenantId: user.tenantId, ...normalizeReseller(parsed.data) },
    select: { id: true },
  });
  revalidateDisplays();
  // Abre a ficha: é lá que fica o card de usuário e senha do Portal do Representante.
  redirect(`/expositores/revendedores/${reseller.id}`);
}

export async function updateResellerAction(id: string, input: ResellerInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await prisma.reseller.updateMany({
    where: { id, tenantId: user.tenantId },
    data: normalizeReseller(parsed.data),
  });
  if (result.count === 0) return { error: "Revendedor não encontrado." };
  revalidateDisplays();
  return { success: "Revendedor atualizado." };
}

// ---------------------------------------------------------------- Expositores

export async function createDisplayAction(input: DisplayInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = displaySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const code = parsed.data.code.toUpperCase();
  const exists = await prisma.display.findFirst({
    where: { tenantId: user.tenantId, code },
    select: { id: true },
  });
  if (exists) return { error: `Já existe um expositor com o código ${code}.` };

  const resellerId = parsed.data.resellerId || null;
  if (resellerId) {
    const reseller = await prisma.reseller.findFirst({
      where: { id: resellerId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!reseller) return { error: "Revendedor não encontrado." };
  }

  const display = await prisma.display.create({
    data: {
      tenantId: user.tenantId,
      code,
      name: parsed.data.name || null,
      resellerId,
      status: resellerId ? "INSTALLED" : "AVAILABLE",
      installedAt: resellerId ? new Date() : null,
      location: parsed.data.location || null,
      notes: parsed.data.notes || null,
    },
  });
  if (resellerId) {
    await prisma.reseller.updateMany({
      where: { id: resellerId, tenantId: user.tenantId, status: { not: "ACTIVE" } },
      data: { status: "ACTIVE" },
    });
  }
  revalidateDisplays();
  redirect(`/expositores/${display.id}`);
}

export async function updateDisplayAction(id: string, input: DisplayInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = displaySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const display = await prisma.display.findFirst({ where: { id, tenantId: user.tenantId } });
  if (!display) return { error: "Expositor não encontrado." };

  const code = parsed.data.code.toUpperCase();
  if (code !== display.code) {
    const exists = await prisma.display.findFirst({
      where: { tenantId: user.tenantId, code },
      select: { id: true },
    });
    if (exists) return { error: `Já existe um expositor com o código ${code}.` };
  }

  const resellerId = parsed.data.resellerId || null;
  if (resellerId) {
    const reseller = await prisma.reseller.findFirst({
      where: { id: resellerId, tenantId: user.tenantId },
      select: { id: true },
    });
    if (!reseller) return { error: "Revendedor não encontrado." };
  }
  const movedToReseller = resellerId && resellerId !== display.resellerId;

  await prisma.display.update({
    where: { id: display.id },
    data: {
      code,
      name: parsed.data.name || null,
      resellerId,
      location: parsed.data.location || null,
      notes: parsed.data.notes || null,
      ...(display.status !== "RETIRED" && {
        status: resellerId ? "INSTALLED" : "AVAILABLE",
      }),
      ...(movedToReseller && { installedAt: new Date() }),
      ...(!resellerId && { installedAt: null }),
    },
  });
  if (movedToReseller) {
    await prisma.reseller.updateMany({
      where: { id: resellerId, tenantId: user.tenantId, status: { not: "ACTIVE" } },
      data: { status: "ACTIVE" },
    });
  }
  revalidateDisplays(display.id);
  return { success: "Expositor atualizado." };
}

export async function setDisplayRetiredAction(id: string, retired: boolean): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const display = await prisma.display.findFirst({
    where: { id, tenantId: user.tenantId },
    include: { items: { where: { quantity: { gt: 0 } }, select: { id: true } } },
  });
  if (!display) return { error: "Expositor não encontrado." };
  if (retired && display.items.length > 0) {
    return { error: "Recolha ou acerte toda a mercadoria antes de aposentar o expositor." };
  }
  await prisma.display.update({
    where: { id },
    data: retired
      ? { status: "RETIRED", resellerId: null, installedAt: null }
      : { status: "AVAILABLE" },
  });
  revalidateDisplays(id);
  return { success: retired ? "Expositor aposentado." : "Expositor reativado." };
}

// ---------------------------------------------------------------- Mercadoria e acerto

export async function loadDisplayAction(
  displayId: string,
  input: { productId: string; quantity: number; unitPrice: number; saveAsResellerPrice?: boolean }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await loadDisplay(user, displayId, input);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.load",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  revalidatePath("/estoque");
  return { success: "Mercadoria enviada para o expositor." };
}

export async function updateDisplayItemPriceAction(
  displayId: string,
  input: { productId: string; unitPrice: number; saveAsResellerPrice?: boolean }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await updateDisplayItemPrice(user, displayId, input);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.item_price",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  return { success: "Preço atualizado." };
}

export async function returnFromDisplayAction(
  displayId: string,
  input: { productId: string; quantity: number }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await returnFromDisplay(user, displayId, input);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.return",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  revalidatePath("/estoque");
  return { success: "Mercadoria voltou para o estoque da loja." };
}

export async function settleDisplayAction(
  displayId: string,
  input: DisplaySettlementInput
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await settleDisplay(user, displayId, input);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.settlement",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  revalidatePath("/caixa");
  return { success: "Acerto registrado." };
}

export async function receiveSettlementAction(
  settlementId: string,
  input: { paymentMethod: string }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = settlementPaymentSchema.safeParse(input);
  if (!parsed.success) return { error: "Escolha a forma de pagamento." };
  const result = await receiveSettlement(user, settlementId, parsed.data.paymentMethod);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.settlement_paid",
    entity: "display_settlement",
    entityId: settlementId,
    description: result.data.description,
  });
  revalidateDisplays();
  revalidatePath("/expositores/[id]", "page");
  revalidatePath("/caixa");
  return { success: "Recebimento registrado." };
}

// ---------------------------------------------------------------- Tabelas de preço

export async function setDefaultResellerPriceAction(input: {
  productId: string;
  price: number | null;
}): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerPriceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await setDefaultResellerPrice(user.tenantId, parsed.data.productId, parsed.data.price);
  if (!result.ok) return { error: result.error };
  revalidatePath("/expositores/tabela-precos");
  return { success: parsed.data.price === null ? "Preço padrão removido." : "Preço padrão salvo." };
}

export async function setResellerPriceAction(
  resellerId: string,
  input: { productId: string; price: number | null }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerPriceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await setResellerProductPrice(
    user.tenantId,
    resellerId,
    parsed.data.productId,
    parsed.data.price
  );
  if (!result.ok) return { error: result.error };
  revalidatePath(`/expositores/revendedores/${resellerId}`);
  return { success: parsed.data.price === null ? "Preço do revendedor removido." : "Preço do revendedor salvo." };
}

export async function setDefaultResellerCommissionAction(input: {
  productId: string;
  rule: { type: "PERCENT" | "FIXED"; value: number } | null;
}): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = commissionRuleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await setDefaultResellerCommission(user.tenantId, parsed.data.productId, parsed.data.rule);
  if (!result.ok) return { error: result.error };
  revalidatePath("/expositores/tabela-precos");
  return { success: parsed.data.rule === null ? "Comissão padrão removida." : "Comissão padrão salva." };
}

export async function setResellerCommissionAction(
  resellerId: string,
  input: { productId: string; rule: { type: "PERCENT" | "FIXED"; value: number } | null }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = commissionRuleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await setResellerProductCommission(
    user.tenantId,
    resellerId,
    parsed.data.productId,
    parsed.data.rule
  );
  if (!result.ok) return { error: result.error };
  revalidatePath(`/expositores/revendedores/${resellerId}`);
  return {
    success: parsed.data.rule === null ? "Comissão do revendedor removida." : "Comissão do revendedor salva.",
  };
}

// ---------------------------------------------------------------- Portal do Representante

export async function setPortalAccessAction(
  resellerId: string,
  input: PortalAccessInput
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = portalAccessSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await setResellerPortalAccess(user.tenantId, resellerId, {
    username: parsed.data.username,
    password: parsed.data.password || undefined,
    enabled: parsed.data.enabled,
  });
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "reseller.portal_access",
    entity: "reseller",
    entityId: resellerId,
    description: `Usuário ${result.username}: acesso ${parsed.data.enabled ? "liberado" : "bloqueado"}${parsed.data.password ? ", senha definida" : ""}`,
  });
  revalidatePath(`/expositores/revendedores/${resellerId}`);
  return {
    success: parsed.data.enabled
      ? `Acesso liberado. Login: ${result.username}`
      : "Acesso bloqueado — o representante não consegue mais entrar.",
  };
}

export async function setRestockStatusAction(
  requestId: string,
  status: "DONE" | "CANCELED"
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  if (status !== "DONE" && status !== "CANCELED") return { error: "Situação inválida." };
  const result = await setRestockRequestStatus(user.tenantId, requestId, status, user.id);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "restock.handle",
    entity: "restock_request",
    entityId: requestId,
    description: status === "DONE" ? "Pedido de reposição atendido" : "Pedido de reposição cancelado",
  });
  revalidateDisplays();
  revalidatePath("/expositores/pedidos");
  return { success: status === "DONE" ? "Pedido marcado como atendido." : "Pedido cancelado." };
}
