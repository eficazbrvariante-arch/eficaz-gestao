import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { MachineRates } from "./profitability";

const rate = z.number("Taxa inválida.").min(0, "A taxa não pode ser negativa.").max(30, "Confira a taxa: passou de 30%.").nullable();
export const machineRatesSchema = z.object({ pix: rate, debit: rate, credit: rate });

/** Taxas da maquininha cadastradas pelo dono, em %. São estimativa: o valor certo é o do extrato. */
export async function getMachineRates(tenantId: string): Promise<MachineRates> {
  const row = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { machineFeePix: true, machineFeeDebit: true, machineFeeCredit: true },
  });
  const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return { pix: num(row?.machineFeePix), debit: num(row?.machineFeeDebit), credit: num(row?.machineFeeCredit) };
}

export async function setMachineRates(tenantId: string, rates: MachineRates) {
  const before = await getMachineRates(tenantId);
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { machineFeePix: rates.pix, machineFeeDebit: rates.debit, machineFeeCredit: rates.credit },
  });
  return before;
}
