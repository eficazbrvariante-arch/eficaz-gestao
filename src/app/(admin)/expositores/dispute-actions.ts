"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { recordAudit } from "@/modules/audit/audit-service";
import { closeDispute, openDispute, type SaleDisputeInput } from "@/modules/finance/sale-dispute";

type ActionResult = { error?: string; success?: string };
const NO_PERMISSION = { error: "Só o Administrador registra estorno ou contestação." };

function refresh() {
  revalidatePath("/br-mobile/[id]/acerto", "page");
  revalidatePath("/expositores/revendedores/[id]", "page");
}

export async function openDisputeAction(resellerId: string, input: SaleDisputeInput, requestKey?: string): Promise<ActionResult> {
  const user = await requireUser();
  if (user.role !== "ADMIN") return NO_PERMISSION;
  const actor = { id: user.id, name: user.name ?? "Usuário", tenantId: user.tenantId };
  const result = await openDispute(actor, resellerId, input, requestKey);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId, userId: user.id, userName: user.name, action: "reseller_sale.dispute", entity: "sale_dispute",
    entityId: result.data.id, description: result.data.description, reason: input.reason.trim(),
    after: { type: input.type, amount: Number(input.amount) },
  });
  refresh();
  return { success: "Registrado. Nada foi descontado de quem vendeu." };
}

export async function closeDisputeAction(disputeId: string, resolution: string): Promise<ActionResult> {
  const user = await requireUser();
  if (user.role !== "ADMIN") return NO_PERMISSION;
  const actor = { id: user.id, name: user.name ?? "Usuário", tenantId: user.tenantId };
  const result = await closeDispute(actor, disputeId, resolution);
  if (!result.ok) return { error: result.error };
  await recordAudit({
    tenantId: user.tenantId, userId: user.id, userName: user.name, action: "reseller_sale.dispute_close", entity: "sale_dispute",
    entityId: disputeId, description: `Decisão: ${resolution.trim()}`, reason: resolution.trim(),
  });
  refresh();
  return { success: "Encerrado." };
}
