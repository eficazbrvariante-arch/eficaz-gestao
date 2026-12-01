"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { passwordSchema } from "@/lib/validations/customer-auth";
import { restockItemsSchema } from "@/lib/validations/display";
import {
  endResellerSession,
  getResellerSession,
  startResellerSession,
} from "@/modules/reseller-portal/portal-session";
import {
  authenticateReseller,
  changeResellerPassword,
  createRestockRequest,
} from "@/modules/reseller-portal/portal-service";

type Result = { error?: string; success?: string };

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

export async function createRestockRequestAction(input: z.input<typeof restockItemsSchema>): Promise<Result> {
  const session = await getResellerSession();
  if (!session) return { error: "Sua sessão expirou. Entre novamente." };
  const parsed = restockItemsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await createRestockRequest(session.tenantId, session.resellerId, {
    displayId: parsed.data.displayId || null,
    notes: parsed.data.notes || null,
    items: parsed.data.items,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/representante");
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
  const session = await getResellerSession();
  if (!session) return { error: "Sua sessão expirou. Entre novamente." };
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const result = await changeResellerPassword(session.resellerId, parsed.data.currentPassword, parsed.data.newPassword);
  if (!result.ok) return { error: result.error };
  return { success: "Senha alterada." };
}
