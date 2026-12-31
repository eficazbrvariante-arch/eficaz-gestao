"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { recordAudit } from "@/modules/audit/audit-service";
import { machineRatesSchema, setMachineRates } from "@/modules/finance/machine-rates";
import type { MachineRates } from "@/modules/finance/profitability";

export async function setMachineRatesAction(input: MachineRates): Promise<{ error?: string; success?: string }> {
  const user = await requireUser();
  if (user.role !== "ADMIN") return { error: "Só o Administrador muda as taxas." };
  const parsed = machineRatesSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const before = await setMachineRates(user.tenantId, parsed.data);
  const text = (r: MachineRates) =>
    [["Pix", r.pix], ["débito", r.debit], ["crédito", r.credit]].map(([label, value]) => `${label} ${value === null ? "sem taxa" : `${value}%`}`).join(", ");
  await recordAudit({
    tenantId: user.tenantId, userId: user.id, userName: user.name, action: "settings.machine_fees", entity: "tenant", entityId: user.tenantId,
    description: `De ${text(before)} para ${text(parsed.data)}`, before, after: parsed.data,
  });
  revalidatePath("/expositores/indicadores");
  revalidatePath("/br-mobile/resultados");
  return { success: "Taxas salvas." };
}
