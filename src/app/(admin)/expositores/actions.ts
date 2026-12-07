"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { parseMoneyInput } from "@/modules/displays/transfer";
import {
  displaySchema,
  pinSchema,
  portalAccessSchema,
  resellerFinanceSchema,
  resellerPriceSchema,
  resellerSchema,
  settlementPaymentSchema,
  type ResellerFinanceInput,
  type DisplayInput,
  type DisplaySettlementInput,
  type PortalAccessInput,
  type ResellerInput,
} from "@/lib/validations/display";
import { recordAudit } from "@/modules/audit/audit-service";
import { formatBRL } from "@/lib/format";
import {
  loadDisplay,
  receiveSettlement,
  returnFromDisplay,
  setDefaultResellerPrice,
  setResellerProductPrice,
  setDisplayItemMinQuantity,
  settleDisplay,
  updateDisplayItemPrice,
} from "@/modules/displays/display-service";
import {
  setResellerPin,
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

/** Custo do expositor: só quem vê custo grava; vazio limpa; texto inválido = erro. */
function acquisitionCostFrom(role: Parameters<typeof canViewProductCost>[0], raw: string | undefined) {
  if (!canViewProductCost(role)) return { skip: true as const };
  const text = (raw ?? "").trim();
  if (!text) return { value: null };
  const value = parseMoneyInput(text);
  if (value === null) return { error: "Custo do expositor inválido." };
  return { value };
}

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

  const cost = acquisitionCostFrom(user.role, parsed.data.acquisitionCost);
  if ("error" in cost) return { error: cost.error };
  const display = await prisma.display.create({
    data: {
      tenantId: user.tenantId,
      ...("value" in cost && { acquisitionCost: cost.value }),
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
  const cost = acquisitionCostFrom(user.role, parsed.data.acquisitionCost);
  if ("error" in cost) return { error: cost.error };

  await prisma.display.update({
    where: { id: display.id },
    data: {
      code,
      ...("value" in cost && { acquisitionCost: cost.value }),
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
  input: {
    productId: string;
    quantity: number;
    unitPrice: number;
    transferPrice: number;
    saveAsResellerPrice?: boolean;
    overrideBlock?: boolean;
    restockRequestId?: string;
  }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  // Só o Admin libera carga de revendedor bloqueado (inadimplência / limite) — fica na auditoria.
  const result = await loadDisplay(user, displayId, input, { canOverrideBlock: user.role === "ADMIN" });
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
  if (result.data.fulfilled) {
    revalidatePath("/expositores/pedidos");
    revalidatePath("/representante/admin/reposicao");
  }
  return { success: "Mercadoria enviada para o expositor." };
}

export async function setDisplayItemMinQuantityAction(
  displayId: string,
  productId: string,
  minQuantity: number
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await setDisplayItemMinQuantity(user, displayId, productId, minQuantity);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.min_quantity",
    entity: "display",
    entityId: displayId,
    description: result.description,
  });
  revalidateDisplays(displayId);
  return { success: "Mínimo salvo." };
}

export async function updateDisplayItemPriceAction(
  displayId: string,
  input: { productId: string; unitPrice: number; transferPrice: number; saveAsResellerPrice?: boolean }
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
  return { success: "Preço e repasse atualizados." };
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
  input: { paymentMethod: string; amount?: number | string; notes?: string }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = settlementPaymentSchema.safeParse({ ...input, amount: input.amount === "" ? undefined : input.amount });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Escolha a forma de pagamento." };
  const result = await receiveSettlement(user, settlementId, parsed.data.paymentMethod, {
    amount: parsed.data.amount,
    notes: parsed.data.notes || null,
  });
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
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: result.data.settled ? "Acerto quitado." : "Parcela registrada." };
}

// ---------------------------------------------------------------- Tabelas de preço

type PriceInput = { productId: string; price?: number | null; transferPrice?: number | null };

function priceMessage(input: PriceInput, who: string) {
  return input.price == null && input.transferPrice == null
    ? `Valores ${who} removidos.`
    : `Valores ${who} salvos.`;
}

export async function setDefaultResellerPriceAction(input: PriceInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerPriceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { productId, ...fields } = parsed.data;
  const result = await setDefaultResellerPrice(user.tenantId, productId, fields);
  if (!result.ok) return { error: result.error };
  revalidatePath("/expositores/tabela-precos");
  return { success: priceMessage(parsed.data, "padrão") };
}

export async function setResellerPriceAction(resellerId: string, input: PriceInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerPriceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { productId, ...fields } = parsed.data;
  const result = await setResellerProductPrice(user.tenantId, resellerId, productId, fields);
  if (!result.ok) return { error: result.error };
  revalidatePath(`/expositores/revendedores/${resellerId}`);
  return { success: priceMessage(parsed.data, "do revendedor") };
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

/** PIN do administrativo do portal — a loja cria ou troca (o revendedor esqueceu, por ex.). */
export async function setResellerPinAction(resellerId: string, pin: string): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = pinSchema.safeParse(pin);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "PIN inválido." };
  const result = await setResellerPin(user.tenantId, resellerId, parsed.data);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "reseller.portal_access",
    entity: "reseller",
    entityId: resellerId,
    description: "PIN do administrativo do portal definido pela loja",
  });
  revalidatePath(`/expositores/revendedores/${resellerId}`);
  return { success: "PIN definido. Passe para o revendedor — ele pode trocar depois no portal." };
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

// ---------------------------------------------------------------- Controle financeiro

/** Limite, prazo e bloqueios do revendedor — só o Admin muda (auditado). */
export async function updateResellerFinanceAction(resellerId: string, input: ResellerFinanceInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user || user.role !== "ADMIN") return { error: "Só o Admin muda limite, prazo e bloqueios." };
  const parsed = resellerFinanceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const before = await prisma.reseller.findFirst({
    where: { id: resellerId, tenantId: user.tenantId },
    select: { name: true, creditLimit: true, paymentTermDays: true, blockRestockWhenOverdue: true, blockRestockWhenOverLimit: true },
  });
  if (!before) return { error: "Revendedor não encontrado." };
  await prisma.reseller.update({ where: { id: resellerId }, data: parsed.data });
  const money = (v: unknown) => (v === null || v === undefined ? "sem limite" : formatBRL(Number(v)));
  const yes = (v: boolean) => (v ? "sim" : "não");
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "reseller.finance",
    entity: "reseller",
    entityId: resellerId,
    description:
      `${before.name}: limite ${money(before.creditLimit)} → ${money(parsed.data.creditLimit)}; ` +
      `prazo ${before.paymentTermDays} → ${parsed.data.paymentTermDays} dias; ` +
      `bloquear se vencido ${yes(before.blockRestockWhenOverdue)} → ${yes(parsed.data.blockRestockWhenOverdue)}; ` +
      `bloquear se passar do limite ${yes(before.blockRestockWhenOverLimit)} → ${yes(parsed.data.blockRestockWhenOverLimit)}.`,
  });
  revalidateDisplays();
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: "Configuração financeira salva." };
}
