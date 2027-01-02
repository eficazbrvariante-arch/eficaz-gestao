"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { passwordSchema } from "@/lib/validations/customer-auth";
import {
  normalizeCustomerPhone,
  pinSchema,
  restockItemsSchema,
  type ResellerCustomerInput,
  type ResellerSaleInput,
} from "@/lib/validations/display";
import {
  createResellerCustomer,
  deleteResellerCustomer,
  findCustomerByPhone,
  updateResellerCustomer,
} from "@/modules/reseller-portal/customer-service";
import {
  endResellerSession,
  getResellerSession,
  lockResellerAdmin,
  requireResellerAdmin,
  startResellerSession,
  unlockResellerAdmin,
} from "@/modules/reseller-portal/portal-session";
import {
  authenticateReseller,
  changeResellerPassword,
  changeResellerPinBySelf,
  createRestockRequest,
  verifyResellerPin,
} from "@/modules/reseller-portal/portal-service";
import {
  cancelResellerSale,
  createCashClosing,
  createResellerSale,
  editResellerSale,
  type ResellerReceipt,
} from "@/modules/reseller-portal/pdv-service";
import { resellerNoticeSchema } from "@/lib/validations/pdv-notice";
import {
  createResellerPdvNotice,
  listResellerPdvNotices,
  type PdvNoticeView,
} from "@/modules/pdv-notices/pdv-notice-service";
import { notifyNewPdvNotice } from "@/modules/push/push-service";
import { recordAudit } from "@/modules/audit/audit-service";
import { formatBRL } from "@/lib/format";
import { prisma } from "@/lib/prisma";

type Result = { error?: string; success?: string };

const EXPIRED = { error: "Sua sessão expirou. Entre novamente." };
const ADMIN_LOCKED = { error: "O administrativo fechou. Digite o PIN de novo." };

/** Estas ações são do PDV do expositor. O motoboy usa as de `(portal)/mobile/actions.ts`, e daqui só o PIN e as mensagens. */
async function getDisplaySession() {
  const session = await getResellerSession();
  return session?.channel === "DISPLAY" ? session : null;
}

const loginSchema = z.object({
  username: z.string().trim().min(1, "Informe o usuário"),
  password: z.string().min(1, "Informe a senha"),
});

export async function resellerLoginAction(input: { username: string; password: string }): Promise<Result> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const ipAddress = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const reseller = await authenticateReseller(parsed.data.username, parsed.data.password, ipAddress);
  if (!reseller) {
    return {
      error:
        "Usuário ou senha incorretos. Depois de 5 tentativas erradas, o acesso fica bloqueado por 15 minutos.",
    };
  }
  await startResellerSession(reseller.tenantId, reseller.resellerId);
  redirect("/representante");
}

export async function resellerLogoutAction() {
  await endResellerSession();
  redirect("/representante/entrar");
}

// ---------------------------------------------------------------- Mensagens para a loja

/** Sem `revalidatePath`: recarregar o PDV aqui atrapalharia uma venda em andamento. */
export async function sendResellerNoticeAction(input: {
  message: string;
}): Promise<{ error: string } | { notices: PdvNoticeView[] }> {
  const session = await getResellerSession();
  if (!session) return EXPIRED;
  const parsed = resellerNoticeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const notice = await createResellerPdvNotice(session, parsed.data.message);
  after(() => notifyNewPdvNotice(session.tenantId, notice, session.channel));
  return { notices: await listResellerPdvNotices(session.tenantId, session.resellerId, session.channel) };
}

// ---------------------------------------------------------------- PDV (atendimento)

export async function createResellerSaleAction(
  input: ResellerSaleInput
): Promise<{ error?: string; receipt?: ResellerReceipt; pinRequired?: boolean; loss?: number }> {
  const session = await getDisplaySession();
  if (!session) return EXPIRED;
  const result = await createResellerSale(session.tenantId, session.resellerId, input);
  if (!result.ok) {
    return {
      error: result.error,
      pinRequired: "pinRequired" in result ? result.pinRequired : undefined,
      loss: "loss" in result ? result.loss : undefined,
    };
  }
  const receipt = result.data;
  // Toda concessão de desconto fica no histórico (inclui brinde e venda abaixo do repasse).
  if (receipt.discountTotal > 0) {
    const sale = await prisma.resellerSale.findFirst({
      where: { id: receipt.id, resellerId: session.resellerId },
      select: { belowTransfer: true, items: { select: { quantity: true, unitPrice: true, transferPrice: true } } },
    });
    // Mesmo critério do serviço: soma só as linhas abaixo do repasse.
    const loss = (sale?.items ?? []).reduce(
      (acc, i) => acc + Math.max(0, i.quantity * (Number(i.transferPrice) - Number(i.unitPrice))),
      0
    );
    await recordAudit({
      tenantId: session.tenantId,
      userId: null,
      userName: `${session.name} (representante)`,
      action: "reseller_sale.discount",
      entity: "ResellerSale",
      entityId: receipt.id,
      description:
        `Venda nº ${receipt.number}: desconto de ${formatBRL(receipt.discountTotal)} ` +
        `(${formatBRL(receipt.subtotal)} → ${formatBRL(receipt.total)})` +
        (sale?.belowTransfer
          ? `, abaixo do repasse${receipt.total === 0 ? " (brinde)" : ""} — prejuízo do representante ${formatBRL(loss)}, confirmado com PIN.`
          : "."),
    });
  }
  revalidatePath("/representante", "layout");
  return { receipt };
}

// ---------------------------------------------------------------- Clientes (PDV: buscar e cadastrar)

/** Busca pelo telefone no PDV: devolve só o nome (o resto fica no administrativo). */
export async function findCustomerAction(phone: string): Promise<{ error?: string; customer?: { id: string; name: string } | null }> {
  const session = await getDisplaySession();
  if (!session) return EXPIRED;
  if (!normalizeCustomerPhone(String(phone ?? ""))) return { error: "Telefone com DDD, ex.: (11) 98765-4321" };
  return { customer: await findCustomerByPhone(session.tenantId, session.resellerId, String(phone)) };
}

export async function createCustomerAction(
  input: ResellerCustomerInput
): Promise<{ error?: string; customer?: { id: string; name: string } }> {
  const session = await getDisplaySession();
  if (!session) return EXPIRED;
  const result = await createResellerCustomer(session.tenantId, session.resellerId, input);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante/admin/clientes");
  return { customer: { id: result.data.id, name: result.data.name } };
}

// ---------------------------------------------------------------- Administrativo (PIN)

export async function unlockAdminAction(pin: string): Promise<Result> {
  const session = await getResellerSession();
  if (!session) return EXPIRED;
  const parsed = pinSchema.safeParse(pin);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "PIN inválido." };
  const result = await verifyResellerPin(session.resellerId, parsed.data);
  if (!result.ok) return { error: result.error };
  await unlockResellerAdmin(session.sessionId);
  revalidatePath("/representante", "layout");
  return { success: "Administrativo liberado." };
}

export async function lockAdminAction() {
  const session = await getResellerSession();
  if (session) await lockResellerAdmin(session.sessionId);
  redirect("/representante");
}

const pinChangeSchema = z
  .object({
    password: z.string().optional(),
    currentPin: z.string().optional(),
    newPin: pinSchema,
    confirmPin: z.string(),
  })
  .refine((d) => d.newPin === d.confirmPin, { message: "A confirmação não bate com o novo PIN", path: ["confirmPin"] });

/** Primeiro PIN (com a senha do portal) ou troca (com o PIN atual). */
export async function changePinAction(input: z.input<typeof pinChangeSchema>): Promise<Result> {
  const session = await getResellerSession();
  if (!session) return EXPIRED;
  const parsed = pinChangeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await changeResellerPinBySelf(session.resellerId, parsed.data);
  if (!result.ok) return { error: result.error };
  await unlockResellerAdmin(session.sessionId);
  revalidatePath("/representante", "layout");
  return { success: session.hasPin ? "PIN trocado." : "PIN criado. O administrativo está liberado." };
}

export async function cancelSaleAction(saleId: string, reason: string): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const result = await cancelResellerSale(session.tenantId, session.resellerId, saleId, String(reason ?? "").slice(0, 200));
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return { success: `Venda nº ${result.data.number} cancelada. Os produtos voltaram para o expositor.` };
}

const editSaleSchema = z.object({
  paymentMethod: z.enum(["CASH", "PIX", "DEBIT", "CREDIT"], { message: "Escolha a forma de pagamento" }),
  prices: z
    .array(
      z.object({
        itemId: z.string().min(1),
        unitPrice: z.coerce.number().min(0, "Preço inválido"),
      })
    )
    .max(200),
  pin: z.string().trim().max(6).optional(),
});

/**
 * Corrige pagamento e/ou preços de uma venda com o caixa aberto (precisa do PIN).
 * Preço abaixo do repasse pede o PIN de novo e devolve o prejuízo para a tela.
 */
export async function editSaleAction(
  saleId: string,
  input: z.input<typeof editSaleSchema>
): Promise<Result & { pinRequired?: boolean; loss?: number }> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const parsed = editSaleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await editResellerSale(session.tenantId, session.resellerId, saleId, parsed.data);
  if (!result.ok) return { error: result.error, pinRequired: result.pinRequired, loss: result.loss };
  const { data } = result;

  const parts = [
    data.payment ? `pagamento ${data.payment.before} → ${data.payment.after}` : null,
    ...data.prices.map((p) => `"${p.name}": ${formatBRL(p.before)} → ${formatBRL(p.after)}`),
  ].filter(Boolean);
  const totalText =
    data.totalAfter !== data.totalBefore
      ? ` Total ${formatBRL(data.totalBefore)} → ${formatBRL(data.totalAfter)}.`
      : "";
  const lossText = data.belowTransfer
    ? ` Abaixo do repasse, autorizada com PIN: prejuízo de ${formatBRL(data.loss)} assumido pelo representante.`
    : "";
  await recordAudit({
    tenantId: session.tenantId,
    userId: null,
    userName: `${session.name} (representante)`,
    action: "reseller_sale.edit",
    entity: "ResellerSale",
    entityId: saleId,
    description: `Corrigiu a venda nº ${data.number} no PDV do portal — ${parts.join("; ")}.${totalText}${lossText}`,
  });

  revalidatePath("/representante", "layout");
  return { success: `Venda nº ${data.number} corrigida.` };
}

export async function updateCustomerAction(customerId: string, input: ResellerCustomerInput): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const result = await updateResellerCustomer(session.tenantId, session.resellerId, customerId, input);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante/admin/clientes", "layout");
  return { success: "Cliente atualizado." };
}

/** Exclusão a pedido do cliente: apaga os dados pessoais; as vendas ficam, sem o vínculo. */
export async function deleteCustomerAction(customerId: string): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const result = await deleteResellerCustomer(session.tenantId, session.resellerId, customerId);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: session.tenantId,
    userId: null,
    userName: `${session.name} (representante)`,
    action: "reseller_customer.delete",
    entity: "ResellerCustomer",
    entityId: customerId,
    // Sem nome nem telefone: o registro de auditoria não guarda o dado apagado.
    description: "Excluiu um cliente do cadastro do portal (as vendas continuam, sem o vínculo).",
  });
  revalidatePath("/representante/admin/clientes", "layout");
  return { success: "Cliente excluído." };
}

export async function closeCashAction(): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const result = await createCashClosing(session.tenantId, session.resellerId);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return { success: "Caixa fechado. O repasse continua pendente até o acerto com a Eficaz BR." };
}

export async function createRestockRequestAction(input: z.input<typeof restockItemsSchema>): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const parsed = restockItemsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await createRestockRequest(session.tenantId, session.resellerId, {
    displayId: parsed.data.displayId || null,
    notes: parsed.data.notes || null,
    items: parsed.data.items,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return { success: "Pedido enviado! A Eficaz BR vai separar e levar na próxima visita." };
}

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe a senha atual"),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "A confirmação não bate com a nova senha",
    path: ["confirmPassword"],
  });

export async function changeResellerPasswordAction(input: z.input<typeof changePasswordSchema>): Promise<Result> {
  const session = await requireResellerAdmin();
  if (!session) return ADMIN_LOCKED;
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await changeResellerPassword(session.resellerId, parsed.data.currentPassword, parsed.data.newPassword);
  if (!result.ok) return { error: result.error };
  return { success: "Senha alterada." };
}
