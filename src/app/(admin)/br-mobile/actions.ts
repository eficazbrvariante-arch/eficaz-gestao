"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { canEditBrMobile, canManageBrMobile, canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import type { MobileLossInput, MobileResellerInput, MobileSettlementInput, MobileShipmentInput } from "@/lib/validations/br-mobile";
import { displayCashEntrySchema, type DisplayCashEntryInput } from "@/lib/validations/display-cash";
import { prisma } from "@/lib/prisma";
import { recordAudit, type AuditAction } from "@/modules/audit/audit-service";
import { createDisplayCashEntry } from "@/modules/displays/display-cash-service";
import { returnFromDisplay } from "@/modules/displays/display-service";
import { createMobileReseller, setCatalogCategories, updateMobileReseller } from "@/modules/br-mobile/mobile-service";
import { cancelMobileRestock } from "@/modules/br-mobile/mobile-sales-service";
import { confirmMachineSales, markMachineMissing, registerMobileLoss, settleMobile } from "@/modules/br-mobile/settlement-service";
import { cancelShipment, sendShipment } from "@/modules/br-mobile/shipment-service";

type ActionResult = { error?: string; success?: string };
type SessionUser = Awaited<ReturnType<typeof requireUser>>;

const NO_PERMISSION = { error: "Seu perfil não tem permissão para isto no BR Mobile." };

const actorOf = (user: SessionUser) => ({ id: user.id, name: user.name ?? user.email ?? "Usuário", tenantId: user.tenantId });

function audit(user: SessionUser, action: AuditAction, entity: string, entityId: string, description: string) {
  return recordAudit({ tenantId: user.tenantId, userId: user.id, userName: user.name, action, entity, entityId, description });
}

function refresh(resellerId?: string) {
  revalidatePath("/br-mobile");
  if (resellerId) revalidatePath(`/br-mobile/${resellerId}`, "layout");
}

export async function createMobileResellerAction(input: MobileResellerInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canEditBrMobile(user.role)) return NO_PERMISSION;
  const result = await createMobileReseller(user.tenantId, input);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.create", "reseller", result.data.id, `${result.data.code} — ${input.name.trim()}, limite ${formatBRL(Number(input.creditLimit))}`);
  refresh();
  redirect(`/br-mobile/${result.data.id}`);
}

export async function updateMobileResellerAction(id: string, input: MobileResellerInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canEditBrMobile(user.role)) return NO_PERMISSION;
  const result = await updateMobileReseller(user.tenantId, id, input);
  if (!result.ok) return { error: result.error };
  await audit(
    user, "br_mobile.update", "reseller", id,
    `${result.data.code} — ${input.name.trim()}: ${input.status === "ACTIVE" ? "ativo" : "inativo"}, limite ${formatBRL(Number(input.creditLimit))}`
  );
  refresh(id);
  return { success: "Cadastro salvo." };
}

export async function setCatalogAction(categoryIds: string[]): Promise<ActionResult> {
  const user = await requireUser();
  if (!canEditBrMobile(user.role)) return NO_PERMISSION;
  const parsed = z.array(z.string().min(1).max(40)).max(500).safeParse(categoryIds);
  if (!parsed.success) return { error: "Dados inválidos." };
  const count = await setCatalogCategories(user.tenantId, parsed.data);
  await audit(user, "br_mobile.catalog", "category", "catalog", `${count} categoria(s) no catálogo`);
  revalidatePath("/br-mobile", "layout");
  return { success: count === 1 ? "Catálogo salvo com 1 categoria." : `Catálogo salvo com ${count} categorias.` };
}

export async function sendShipmentAction(resellerId: string, input: MobileShipmentInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  const result = await sendShipment(actorOf(user), resellerId, input);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.shipment", "mobile_shipment", result.data.id, result.data.description);
  refresh(resellerId);
  return { success: "Enviado. A mercadoria entra na mochila quando ele confirmar." };
}

export async function cancelShipmentAction(shipmentId: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  const result = await cancelShipment(actorOf(user), shipmentId);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.shipment_cancel", "mobile_shipment", shipmentId, result.data.description);
  refresh(result.data.resellerId);
  return { success: "Envio cancelado. A mercadoria voltou ao estoque da loja." };
}

/** Mercadoria que ele trouxe de volta: sai da mochila e entra no estoque da loja. */
export async function returnFromBackpackAction(resellerId: string, productId: string, quantity: number): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  const backpack = await prisma.display.findFirst({
    where: { tenantId: user.tenantId, resellerId, channel: "MOBILE" },
    select: { id: true },
  });
  if (!backpack) return { error: "Mochila não encontrada." };
  const result = await returnFromDisplay(actorOf(user), backpack.id, { productId, quantity });
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.return", "display", backpack.id, result.data.description);
  refresh(resellerId);
  return { success: "Mercadoria devolvida ao estoque da loja." };
}

export async function refuseRestockAction(resellerId: string, requestId: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  if (!(await cancelMobileRestock(user.tenantId, resellerId, requestId, user.id))) return { error: "Este pedido já foi tratado. Atualize a tela." };
  await audit(user, "br_mobile.restock_cancel", "restock_request", requestId, "Pedido de reposição cancelado pela loja");
  refresh(resellerId);
  return { success: "Pedido cancelado." };
}

// ---------------------------------------------------------------- Dinheiro (só Admin)

export async function confirmMachineSalesAction(resellerId: string, saleIds: string[]): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const parsed = z.array(z.string().min(1).max(40)).min(1).max(2000).safeParse(saleIds);
  if (!parsed.success) return { error: "Dados inválidos." };
  const result = await confirmMachineSales(actorOf(user), resellerId, parsed.data);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.machine_check", "reseller", resellerId, `${result.data.count} venda(s) conferida(s) na maquininha`);
  refresh(resellerId);
  return { success: result.data.count === 1 ? "1 venda conferida." : `${result.data.count} vendas conferidas.` };
}

export async function markMachineMissingAction(resellerId: string, saleId: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await markMachineMissing(actorOf(user), resellerId, saleId);
  if (!result.ok) return { error: result.error };
  const { number, total } = result.data;
  await audit(user, "br_mobile.machine_missing", "ResellerSale", saleId, `Venda nº ${number} (${formatBRL(total)}) não caiu na maquininha e passou para dinheiro`);
  refresh(resellerId);
  return { success: `Venda nº ${number} passou para dinheiro. Ele entrega ${formatBRL(total)}.` };
}

export async function registerLossAction(resellerId: string, input: MobileLossInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await registerMobileLoss(actorOf(user), resellerId, input);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.loss", "reseller", resellerId, result.data.description);
  refresh(resellerId);
  return { success: "Perda registrada." };
}

export async function settleMobileAction(resellerId: string, input: MobileSettlementInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await settleMobile(actorOf(user), resellerId, input);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.settlement", "display_settlement", result.data.id, result.data.description);
  refresh(resellerId);
  revalidatePath("/br-mobile/caixa");
  return { success: "Acerto feito." };
}

export async function createMobileCashEntryAction(input: DisplayCashEntryInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const parsed = displayCashEntrySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await createDisplayCashEntry(actorOf(user), parsed.data, "MOBILE");
  if (!result.ok) return { error: result.error };
  const text = `${parsed.data.type === "OUT" ? "Retirada" : "Entrada"} de ${formatBRL(parsed.data.amount)}`;
  await audit(user, "br_mobile.cash_entry", "display_cash", "mobile", `${text} no Caixa dos Motoboys: ${parsed.data.description}`);
  revalidatePath("/br-mobile/caixa");
  return { success: `${text} registrada.` };
}
