"use server";

import { after } from "next/server";
import { decodeIdentityPhoto } from "@/lib/identity-photo";
import { requireUser } from "@/lib/session";
import { canSell } from "@/lib/permissions";
import { pdvNoticeSchema, type PdvNoticeInput } from "@/lib/validations/pdv-notice";
import { createPdvNotice, listRecentPdvNotices, type PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import { notifyNewPdvNotice } from "@/modules/push/push-service";

/** Sem `revalidatePath`: recarregar o PDV aqui atrapalharia uma venda em andamento. */
export async function sendPdvNoticeAction(
  input: PdvNoticeInput
): Promise<{ error: string } | { notices: PdvNoticeView[] }> {
  const user = await requireUser();
  if (!canSell(user.role)) return { error: "Seu perfil não pode enviar avisos do PDV." };

  const parsed = pdvNoticeSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await createPdvNotice(
    user.tenantId,
    { id: user.id, name: user.name ?? user.email ?? "Usuário" },
    parsed.data,
    parsed.data.photo ? decodeIdentityPhoto(parsed.data.photo) : null
  );
  if (!result.ok) return { error: result.error };
  after(() => notifyNewPdvNotice(user.tenantId, result.notice));
  return { notices: await listRecentPdvNotices(user.tenantId) };
}
