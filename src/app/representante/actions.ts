"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { passwordSchema } from "@/lib/validations/customer-auth";
import { pinSchema, restockItemsSchema, type ResellerSaleInput } from "@/lib/validations/display";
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
  type ResellerReceipt,
} from "@/modules/reseller-portal/pdv-service";

type Result = { error?: string; success?: string };

const EXPIRED = { error: "Sua sessão expirou. Entre novamente." };
const ADMIN_LOCKED = { error: "O administrativo fechou. Digite o PIN de novo." };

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

// ---------------------------------------------------------------- PDV (atendimento)

export async function createResellerSaleAction(
  input: ResellerSaleInput
): Promise<{ error?: string; receipt?: ResellerReceipt }> {
  const session = await getResellerSession();
  if (!session) return EXPIRED;
  const result = await createResellerSale(session.tenantId, session.resellerId, input);
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante", "layout");
  return { receipt: result.data };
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
