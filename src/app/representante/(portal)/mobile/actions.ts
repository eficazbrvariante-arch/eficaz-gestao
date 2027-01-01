"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { MobileRestockInput, MobileSaleInput } from "@/lib/validations/br-mobile";
import { normalizeCustomerPhone, type ResellerCustomerInput } from "@/lib/validations/display";
import { recordAudit } from "@/modules/audit/audit-service";
import { cancelMobileRestock, requestMobileRestock, sellFromBackpack } from "@/modules/br-mobile/mobile-sales-service";
import { cancelResellerSale, createCashClosing, type ResellerReceipt } from "@/modules/reseller-portal/pdv-service";
import {
  createResellerCustomer,
  deleteResellerCustomer,
  findCustomerByPhone,
  setSaleCustomer,
  updateResellerCustomer,
} from "@/modules/reseller-portal/customer-service";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { confirmShipment, reportShipmentProblem } from "@/modules/br-mobile/shipment-service";

type Result = { error?: string };

const EXPIRED = { error: "Sua sessão expirou. Entre novamente." };

/** Quem é o motoboy vem sempre da sessão, nunca do celular. */
async function mobileSession() {
  const session = await getResellerSession();
  return session?.channel === "MOBILE" ? session : null;
}

export async function confirmShipmentAction(shipmentId: string): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await confirmShipment(session.tenantId, session.resellerId, String(shipmentId));
  revalidatePath("/representante");
  return result.ok ? {} : { error: result.error };
}

export async function reportShipmentProblemAction(shipmentId: string, note: string, received: Record<string, number>): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await reportShipmentProblem(session.tenantId, session.resellerId, String(shipmentId), note, received);
  revalidatePath("/representante");
  return result.ok ? {} : { error: result.error };
}

// ---------------------------------------------------------------- Venda

export async function mobileSaleAction(input: MobileSaleInput): Promise<{ error?: string; receipt?: ResellerReceipt }> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await sellFromBackpack(session.tenantId, session.resellerId, input);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return { receipt: result.data };
}

export async function cancelMobileSaleAction(saleId: string): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const id = String(saleId);
  const result = await cancelResellerSale(session.tenantId, session.resellerId, id, "Cancelada pelo motoboy no celular");
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: session.tenantId, userId: null, userName: `${session.name} (motoboy)`,
    action: "br_mobile.sale_cancel", entity: "ResellerSale", entityId: id,
    description: `Venda nº ${result.data.number} cancelada. A mercadoria voltou para a mochila.`,
  });
  revalidatePath("/representante", "layout");
  return {};
}

// ---------------------------------------------------------------- Clientes (cada motoboy só os dele)

export async function findMobileCustomerAction(phone: string): Promise<{ error?: string; customer?: { id: string; name: string } | null }> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  if (!normalizeCustomerPhone(String(phone ?? ""))) return { error: "Telefone com DDD, ex.: (11) 98765-4321" };
  return { customer: await findCustomerByPhone(session.tenantId, session.resellerId, String(phone)) };
}

/** Sem `customerId`, cadastra; com ele, corrige os dados. */
export async function saveMobileCustomerAction(
  customerId: string | null,
  input: ResellerCustomerInput
): Promise<{ error?: string; customer?: { id: string; name: string } }> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = customerId
    ? await updateResellerCustomer(session.tenantId, session.resellerId, String(customerId), input)
    : await createResellerCustomer(session.tenantId, session.resellerId, input);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante/mobile/clientes", "layout");
  return { customer: { id: result.data.id, name: result.data.name } };
}

export async function setSaleCustomerAction(saleId: string, customerId: string | null): Promise<{ error?: string; firstName?: string | null }> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await setSaleCustomer(session.tenantId, session.resellerId, String(saleId), customerId === null ? null : String(customerId));
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return result.data;
}

/** Exclusão a pedido do cliente: apaga os dados pessoais; as vendas ficam, sem o nome. */
export async function deleteMobileCustomerAction(customerId: string): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await deleteResellerCustomer(session.tenantId, session.resellerId, String(customerId));
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: session.tenantId, userId: null, userName: `${session.name} (motoboy)`,
    action: "reseller_customer.delete", entity: "ResellerCustomer", entityId: String(customerId),
    // Sem nome nem telefone: a auditoria não guarda o dado apagado.
    description: "Excluiu um cliente do cadastro dele (as vendas continuam, sem o nome).",
  });
  revalidatePath("/representante", "layout");
  redirect("/representante/mobile/clientes");
}

// ---------------------------------------------------------------- Fechamento e reposição

export async function closeMobileSalesAction(): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await createCashClosing(session.tenantId, session.resellerId);
  revalidatePath("/representante", "layout");
  return result.ok ? {} : { error: result.error };
}

export async function requestRestockAction(input: MobileRestockInput): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const result = await requestMobileRestock(session.tenantId, session.resellerId, input);
  revalidatePath("/representante/mobile/reposicao");
  return result.ok ? {} : { error: result.error };
}

export async function cancelRestockAction(requestId: string): Promise<Result> {
  const session = await mobileSession();
  if (!session) return EXPIRED;
  const canceled = await cancelMobileRestock(session.tenantId, session.resellerId, String(requestId));
  revalidatePath("/representante/mobile/reposicao");
  return canceled ? {} : { error: "A loja já tratou este pedido." };
}
