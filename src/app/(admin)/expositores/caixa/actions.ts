"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { formatBRL } from "@/lib/format";
import { displayCashEntrySchema, type DisplayCashEntryInput } from "@/lib/validations/display-cash";
import { recordAudit } from "@/modules/audit/audit-service";
import { createDisplayCashEntry, hasDisplayCashAccess } from "@/modules/displays/display-cash-service";

export async function createDisplayCashEntryAction(
  input: DisplayCashEntryInput,
  requestKey?: string
): Promise<{ error?: string; success?: string }> {
  const user = await requireUser();
  if (!(await hasDisplayCashAccess(user))) return { error: "Você não tem acesso ao Caixa dos Expositores." };

  const parsed = displayCashEntrySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await createDisplayCashEntry(user, parsed.data, "DISPLAY", requestKey);
  if (!result.ok) return { error: result.error };

  const label = parsed.data.type === "OUT" ? "Retirada" : "Entrada";
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name,
    action: "display_cash.entry",
    entity: "display_cash",
    description: `${label} de ${formatBRL(parsed.data.amount)} no Caixa dos Expositores: ${parsed.data.description}`,
  });
  revalidatePath("/expositores/caixa");
  return { success: `${label} de ${formatBRL(parsed.data.amount)} registrada.` };
}
