"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { canEditBrMobile, canManageBrMobile, canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import type { MissingResolutionInput, StockCheckInput, MobileLossInput, MobileResellerInput, MobileSettlementInput, MobileShipmentInput } from "@/lib/validations/br-mobile";
import { displayCashEntrySchema, type DisplayCashEntryInput } from "@/lib/validations/display-cash";
import { prisma } from "@/lib/prisma";
import { recordAudit, type AuditAction, type AuditEntry } from "@/modules/audit/audit-service";
import { createDisplayCashEntry } from "@/modules/displays/display-cash-service";
import { returnFromDisplay } from "@/modules/displays/display-service";
import { createMobileReseller, setCatalogCategories, updateMobileReseller } from "@/modules/br-mobile/mobile-service";
import { saveStockCheck } from "@/modules/br-mobile/stock-check-service";
import { RESELLER_STATUS_LABELS } from "../expositores/labels";
import { cancelMobileRestock } from "@/modules/br-mobile/mobile-sales-service";
import {
  confirmMachineSales, markMachineMissing, registerMobileLoss, restoreMachinePayment, settleMobile, undoMobileSettlement,
} from "@/modules/br-mobile/settlement-service";
import { cancelShipment, resolveMissing, sendShipment } from "@/modules/br-mobile/shipment-service";

type ActionResult = { error?: string; success?: string };
type SessionUser = Awaited<ReturnType<typeof requireUser>>;

const NO_PERMISSION = { error: "Seu perfil não tem permissão para isto no BR Mobile." };

const actorOf = (user: SessionUser) => ({ id: user.id, name: user.name ?? user.email ?? "Usuário", tenantId: user.tenantId });

function audit(
  user: SessionUser,
  action: AuditAction,
  entity: string,
  entityId: string,
  description: string,
  extra: Pick<AuditEntry, "reason" | "before" | "after"> = {}
) {
  return recordAudit({ tenantId: user.tenantId, userId: user.id, userName: user.name, action, entity, entityId, description, ...extra });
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
  const { code, statusBefore, limitBefore } = result.data;
  await audit(
    user, statusBefore === input.status ? "br_mobile.update" : "reseller.status", "reseller", id,
    `${code} — ${input.name.trim()}: ${RESELLER_STATUS_LABELS[input.status].toLowerCase()}, limite ${formatBRL(Number(input.creditLimit))}`,
    { before: { status: statusBefore, creditLimit: limitBefore }, after: { status: input.status, creditLimit: Number(input.creditLimit) } }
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

export async function resolveMissingAction(shipmentId: string, input: MissingResolutionInput): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await resolveMissing(actorOf(user), shipmentId, input);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.shipment_missing", "mobile_shipment", shipmentId, result.data.description, {
    reason: input.note.trim(), after: { resolution: input.resolution },
  });
  refresh(result.data.resellerId);
  return { success: "Falta resolvida." };
}

export async function saveStockCheckAction(resellerId: string, input: StockCheckInput, requestKey?: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  const result = await saveStockCheck(actorOf(user), resellerId, input, requestKey);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.stock_check", "stock_check", result.data.id, result.data.description);
  refresh(resellerId);
  const { missing, surplus } = result.data;
  return { success: missing + surplus === 0 ? "Conferência salva. Tudo bateu." : "Conferência salva com diferença. Resolva cada caso." };
}

/** Mercadoria que ele trouxe de volta: sai da mochila e entra no estoque da loja. */
export async function returnFromBackpackAction(
  resellerId: string,
  productId: string,
  quantity: number,
  requestKey?: string
): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return NO_PERMISSION;
  const backpack = await prisma.display.findFirst({
    where: { tenantId: user.tenantId, resellerId, channel: "MOBILE" },
    select: { id: true },
  });
  if (!backpack) return { error: "Mochila não encontrada." };
  const result = await returnFromDisplay(actorOf(user), backpack.id, { productId, quantity }, requestKey);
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

export async function confirmMachineSalesAction(resellerId: string, saleIds: string[], reference?: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const parsed = z.array(z.string().min(1).max(40)).min(1).max(2000).safeParse(saleIds);
  if (!parsed.success) return { error: "Dados inválidos." };
  const result = await confirmMachineSales(actorOf(user), resellerId, parsed.data, reference);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.machine_check", "reseller", resellerId, `${result.data.count} venda(s) conferida(s) na maquininha`, {
    after: { saleIds: parsed.data, reference: reference?.trim() || null },
  });
  refresh(resellerId);
  return { success: result.data.count === 1 ? "1 venda conferida." : `${result.data.count} vendas conferidas.` };
}

export async function markMachineMissingAction(resellerId: string, saleId: string, reason: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await markMachineMissing(actorOf(user), resellerId, saleId, reason);
  if (!result.ok) return { error: result.error };
  const { number, total, before } = result.data;
  await audit(user, "br_mobile.machine_missing", "ResellerSale", saleId, `Venda nº ${number} (${formatBRL(total)}) não caiu na maquininha e passou para dinheiro: ${reason.trim()}`, {
    reason: reason.trim(), before: { paymentMethod: before }, after: { paymentMethod: "CASH" },
  });
  refresh(resellerId);
  return { success: `Venda nº ${number} passou para dinheiro. Ele entrega ${formatBRL(total)}.` };
}

/** O pagamento que não tinha sido achado apareceu no extrato. */
export async function restorePaymentAction(resellerId: string, saleId: string, input: { reference: string; reason: string }): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await restoreMachinePayment(actorOf(user), resellerId, saleId, input);
  if (!result.ok) return { error: result.error };
  const { number, total, credited } = result.data;
  await audit(
    user, "br_mobile.payment_found", "ResellerSale", saleId,
    `Venda nº ${number}: pagamento de ${formatBRL(total)} achado depois${credited ? ". Como já tinha sido acertada, a loja passou a dever esse valor a ele" : ""}`,
    { reason: input.reason.trim(), after: { reference: input.reference.trim(), credited } }
  );
  refresh(resellerId);
  return { success: credited ? `A loja passou a dever ${formatBRL(total)} a ele. Entra no próximo acerto.` : `Venda nº ${number} voltou para a forma original.` };
}

export async function undoMobileSettlementAction(resellerId: string, settlementId: string, reason: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await undoMobileSettlement(actorOf(user), resellerId, settlementId, reason);
  if (!result.ok) return { error: result.error };
  await audit(user, "br_mobile.settlement_undo", "display_settlement", settlementId, `${result.data.description} Motivo: ${reason.trim()}`, {
    reason: reason.trim(), before: result.data.before,
  });
  refresh(resellerId);
  revalidatePath("/br-mobile/caixa");
  return { success: "Acerto desfeito. As vendas voltaram a ficar em aberto." };
}

export async function registerLossAction(resellerId: string, input: MobileLossInput, requestKey?: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const result = await registerMobileLoss(actorOf(user), resellerId, input, requestKey);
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

export async function createMobileCashEntryAction(input: DisplayCashEntryInput, requestKey?: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return NO_PERMISSION;
  const parsed = displayCashEntrySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await createDisplayCashEntry(actorOf(user), parsed.data, "MOBILE", requestKey);
  if (!result.ok) return { error: result.error };
  const text = `${parsed.data.type === "OUT" ? "Retirada" : "Entrada"} de ${formatBRL(parsed.data.amount)}`;
  await audit(user, "br_mobile.cash_entry", "display_cash", "mobile", `${text} no Caixa dos Motoboys: ${parsed.data.description}`);
  revalidatePath("/br-mobile/caixa");
  return { success: `${text} registrada.` };
}
