"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { parseMoneyInput } from "@/modules/displays/transfer";
import { geocodeAddress, isValidPoint } from "@/modules/displays/geocode";
import {
  displaySchema,
  pinSchema,
  portalAccessSchema,
  resellerFinanceSchema,
  resellerPriceSchema,
  resellerSchema,
  payCommissionSchema,
  receiveFromDisplaySchema,
  settlementPaymentSchema,
  type ResellerFinanceInput,
  type DisplayInput,
  type DisplaySettlementInput,
  type PortalAccessInput,
  type ResellerInput,
} from "@/lib/validations/display";
import { RESELLER_STATUS_LABELS } from "./labels";
import { displayAccountError, statusChangeError } from "@/modules/finance/partner-exit";
import { recordAudit } from "@/modules/audit/audit-service";
import { hasDisplayCashAccess } from "@/modules/displays/display-cash-service";
import { undoDisplayActivity, type UndoTarget } from "@/modules/displays/display-undo";
import { setCashClosingReviewed } from "@/modules/reseller-portal/closing-review";
import { formatBRL } from "@/lib/format";
import {
  NO_NEW_GOODS,
  loadDisplay,
  payDisplayCommission,
  receiveFromDisplay,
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

const CLOSED_RESELLER = "Este representante está suspenso, em encerramento ou encerrado. Mude a situação dele antes.";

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
    addressNumber: data.addressNumber || null,
    addressCity: data.addressCity || null,
    addressState: data.addressState ? data.addressState.toUpperCase() : null,
    status: data.status,
    notes: data.notes || null,
  };
}

export async function createResellerAction(input: ResellerInput): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = resellerSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const data = normalizeReseller(parsed.data);
  const point = await geocodeAddress({
    street: data.addressStreet,
    number: data.addressNumber,
    city: data.addressCity,
    state: data.addressState,
  });
  const reseller = await prisma.reseller.create({
    data: { tenantId: user.tenantId, ...data, ...(point && { ...point, geocodedAt: new Date() }) },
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

  const current = await prisma.reseller.findFirst({
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
    select: { status: true, addressStreet: true, addressNumber: true, addressCity: true, addressState: true, latitude: true },
  });
  if (!current) return { error: "Revendedor não encontrado." };
  const blocked = await statusChangeError(user.tenantId, id, current.status, parsed.data.status);
  if (blocked) return { error: blocked };
  const data = normalizeReseller(parsed.data);
  // Endereço mudou (ou ainda sem ponto): busca de novo — o pino manual é substituído.
  const addressChanged =
    data.addressStreet !== current.addressStreet ||
    data.addressNumber !== current.addressNumber ||
    data.addressCity !== current.addressCity ||
    data.addressState !== current.addressState;
  let location: { latitude: number | null; longitude: number | null; geocodedAt: Date | null } | null = null;
  let located: boolean | null = null;
  if (addressChanged || current.latitude === null) {
    const point = await geocodeAddress({
      street: data.addressStreet,
      number: data.addressNumber,
      city: data.addressCity,
      state: data.addressState,
    });
    located = point !== null;
    if (point) location = { ...point, geocodedAt: new Date() };
    else if (addressChanged) location = { latitude: null, longitude: null, geocodedAt: null };
  }
  await prisma.reseller.update({ where: { id }, data: { ...data, ...location } });
  if (data.status !== current.status) {
    await recordAudit({
      tenantId: user.tenantId, userId: user.id, userName: user.name, action: "reseller.status", entity: "reseller", entityId: id,
      description: `${data.name}: ${RESELLER_STATUS_LABELS[current.status]} → ${RESELLER_STATUS_LABELS[data.status]}`,
      before: { status: current.status }, after: { status: data.status },
    });
  }
  revalidateDisplays();
  revalidatePath(`/expositores/revendedores/${id}`);
  revalidatePath("/expositores/mapa");
  if (located === false && data.addressStreet && data.addressCity) {
    return { success: "Revendedor atualizado. Não achamos o endereço no mapa — ajuste o pino na ficha." };
  }
  return { success: "Revendedor atualizado." };
}

/** Pino ajustado à mão no mapa da ficha do revendedor. */
export async function setResellerLocationAction(
  id: string,
  point: { latitude: number; longitude: number } | null
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  if (point && !isValidPoint(point.latitude, point.longitude)) return { error: "Ponto fora do Brasil." };
  const result = await prisma.reseller.updateMany({
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
    data: point
      ? { latitude: point.latitude, longitude: point.longitude, geocodedAt: new Date() }
      : { latitude: null, longitude: null, geocodedAt: null },
  });
  if (result.count === 0) return { error: "Revendedor não encontrado." };
  revalidatePath(`/expositores/revendedores/${id}`);
  revalidatePath("/expositores/mapa");
  return { success: point ? "Localização salva." : "Localização removida." };
}

/** Busca de novo pelo endereço cadastrado (botão da ficha). */
export async function geocodeResellerAction(id: string): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const reseller = await prisma.reseller.findFirst({
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
    select: { addressStreet: true, addressNumber: true, addressCity: true, addressState: true },
  });
  if (!reseller) return { error: "Revendedor não encontrado." };
  if (!reseller.addressStreet || !reseller.addressCity) return { error: "Cadastre rua e cidade do ponto primeiro." };
  const point = await geocodeAddress({
    street: reseller.addressStreet,
    number: reseller.addressNumber,
    city: reseller.addressCity,
    state: reseller.addressState,
  });
  if (!point) return { error: "Endereço não encontrado no mapa. Arraste o pino até o ponto." };
  await prisma.reseller.update({ where: { id }, data: { ...point, geocodedAt: new Date() } });
  revalidatePath(`/expositores/revendedores/${id}`);
  revalidatePath("/expositores/mapa");
  return { success: "Ponto localizado pelo endereço." };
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
      where: { id: resellerId, tenantId: user.tenantId, channel: "DISPLAY" },
      select: { status: true },
    });
    if (!reseller) return { error: "Revendedor não encontrado." };
    if (NO_NEW_GOODS.includes(reseller.status)) return { error: CLOSED_RESELLER };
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
      where: { id: resellerId, tenantId: user.tenantId, status: { in: ["PROSPECT", "NEGOTIATING"] } },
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

  const display = await prisma.display.findFirst({ where: { id, tenantId: user.tenantId, channel: "DISPLAY" } });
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
      where: { id: resellerId, tenantId: user.tenantId, channel: "DISPLAY" },
      select: { status: true },
    });
    if (!reseller) return { error: "Revendedor não encontrado." };
    if (resellerId !== display.resellerId && NO_NEW_GOODS.includes(reseller.status)) return { error: CLOSED_RESELLER };
  }
  const movedToReseller = resellerId && resellerId !== display.resellerId;
  if (display.resellerId && resellerId !== display.resellerId) {
    const problem = await displayAccountError(user.tenantId, display.id);
    if (problem) return { error: problem };
  }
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
      where: { id: resellerId, tenantId: user.tenantId, status: { in: ["PROSPECT", "NEGOTIATING"] } },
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
    where: { id, tenantId: user.tenantId, channel: "DISPLAY" },
    include: { items: { where: { quantity: { gt: 0 } }, select: { id: true } } },
  });
  if (!display) return { error: "Expositor não encontrado." };
  if (retired && display.items.length > 0) {
    return { error: "Recolha ou acerte toda a mercadoria antes de aposentar o expositor." };
  }
  const problem = retired ? await displayAccountError(user.tenantId, id) : null;
  if (problem) return { error: problem };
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
  },
  requestKey?: string
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  // Só o Admin libera carga de revendedor bloqueado (inadimplência / limite) — fica na auditoria.
  const result = await loadDisplay(user, displayId, input, { canOverrideBlock: user.role === "ADMIN", requestKey });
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
  input: { productId: string; quantity: number },
  requestKey?: string
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await returnFromDisplay(user, displayId, input, requestKey);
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
  input: DisplaySettlementInput,
  requestKey?: string
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const result = await settleDisplay(user, displayId, input, requestKey);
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
  revalidatePath("/expositores/caixa");
  return { success: "Acerto registrado." };
}

/** Recebe um valor do expositor pelo topo da ficha (ver `receiveFromDisplay`). */
export async function receiveFromDisplayAction(
  displayId: string,
  input: { paymentMethod: string; amount: number; confirmedBalance?: number }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = receiveFromDisplaySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await receiveFromDisplay(user, displayId, parsed.data);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.settlement_paid",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  revalidatePath("/expositores/caixa");
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: `${formatBRL(parsed.data.amount)} no Caixa dos Expositores.` };
}

/** Paga a comissão que a Eficaz BR deve ao expositor. Tira dinheiro do caixa: exige o acesso a ele. */
export async function payDisplayCommissionAction(
  displayId: string,
  input: { paymentMethod: string; amount: number }
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user || !(await hasDisplayCashAccess(user))) return NO_PERMISSION;
  const parsed = payCommissionSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await payDisplayCommission(user, displayId, parsed.data);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display.commission_paid",
    entity: "display",
    entityId: displayId,
    description: result.data.description,
  });
  revalidateDisplays(displayId);
  revalidatePath("/expositores/caixa");
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: `Comissão de ${formatBRL(parsed.data.amount)} paga. Saiu do Caixa dos Expositores.` };
}

export async function receiveSettlementAction(
  settlementId: string,
  input: { paymentMethod: string; amount?: number | string; notes?: string },
  requestKey?: string
): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const parsed = settlementPaymentSchema.safeParse({ ...input, amount: input.amount === "" ? undefined : input.amount });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Escolha a forma de pagamento." };
  const result = await receiveSettlement(user, settlementId, parsed.data.paymentMethod, {
    amount: parsed.data.amount,
    notes: parsed.data.notes || null,
    requestKey,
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
  revalidatePath("/expositores/caixa");
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: result.data.settled ? "Acerto quitado." : "Parcela registrada." };
}

const undoSchema = z.object({ kind: z.enum(["SETTLEMENT", "RECEIPT", "MOVEMENT"]), id: z.string().min(1).max(40) });

/** Desfaz um acerto, recebimento, carga ou recolhimento. Só Admin. A auditoria é gravada junto, no serviço. */
export async function undoDisplayActivityAction(displayId: string, target: UndoTarget): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (user?.role !== "ADMIN") return NO_PERMISSION;
  const parsed = undoSchema.safeParse(target);
  if (!parsed.success) return { error: "Dados inválidos." };
  const result = await undoDisplayActivity(user, displayId, parsed.data);
  if (!result.ok) return { error: result.error };
  revalidateDisplays(displayId);
  revalidatePath("/expositores/caixa");
  revalidatePath("/expositores/revendedores/[id]", "page");
  revalidatePath("/estoque");
  return { success: "Desfeito. Ficou anotado no histórico." };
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
  revalidatePath(`/br-mobile/${resellerId}`);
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
  revalidatePath("/br-mobile", "layout");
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
    where: { id: resellerId, tenantId: user.tenantId, channel: "DISPLAY" },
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
    before: {
      creditLimit: before.creditLimit === null ? null : Number(before.creditLimit), paymentTermDays: before.paymentTermDays,
      blockRestockWhenOverdue: before.blockRestockWhenOverdue, blockRestockWhenOverLimit: before.blockRestockWhenOverLimit,
    },
    after: { ...parsed.data },
  });
  revalidateDisplays();
  revalidatePath("/expositores/revendedores/[id]", "page");
  return { success: "Configuração financeira salva." };
}

// ---------------------------------------------------------------- Fechamentos de caixa do portal

/** Confere (ou volta para "novo") a cópia de um fechamento de caixa do representante. */
export async function setCashClosingReviewedAction(closingId: string, reviewed: boolean): Promise<ActionResult> {
  const user = await requireDisplayManager();
  if (!user) return NO_PERMISSION;
  const reviewer = user.name ?? user.email ?? "Usuário";
  const ok = await setCashClosingReviewed(user.tenantId, closingId, reviewed, reviewer);
  if (!ok) return { error: "Fechamento não encontrado." };
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: reviewed ? "cash_closing.review" : "cash_closing.unreview",
    entity: "reseller_cash_closing",
    entityId: closingId,
    description: reviewed ? "Fechamento de caixa do representante conferido" : "Conferência do fechamento desfeita",
  });
  revalidateDisplays();
  revalidatePath("/expositores/fechamentos");
  return { success: reviewed ? "Fechamento conferido." : "Fechamento voltou para conferir." };
}
