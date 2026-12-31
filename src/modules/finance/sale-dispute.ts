import { z } from "zod";
import { longTransaction } from "@/lib/long-transaction";
import { prisma } from "@/lib/prisma";
import { formatBRL } from "@/lib/format";
import { reasonSchema } from "@/lib/validations/br-mobile";
import { round2 } from "@/modules/displays/transfer";
import { ALREADY_DONE, claimOperation } from "./operation-key";

/**
 * Estorno, contestação do cartão ou devolução depois da venda. Só registra: a
 * venda continua, o estoque não volta sozinho e nada é descontado de quem
 * vendeu. Quem paga é decisão do dono, caso a caso.
 */
type Actor = { id: string; name: string; tenantId: string };

export const DISPUTE_TYPES = ["REFUND", "CHARGEBACK", "RETURN"] as const;
export const saleDisputeSchema = z.object({
  number: z.coerce.number("Informe o número da venda.").int().positive("Informe o número da venda."),
  type: z.enum(DISPUTE_TYPES, { message: "Escolha o que aconteceu." }),
  amount: z.number("Informe o valor.").positive("Informe o valor.").max(1_000_000),
  reason: reasonSchema,
});
export type SaleDisputeInput = z.input<typeof saleDisputeSchema>;

export async function openDispute(actor: Actor, resellerId: string, input: unknown, requestKey?: string) {
  const parsed = saleDisputeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  const { number, type, amount, reason } = parsed.data;
  const { tenantId } = actor;
  return longTransaction(async (tx) => {
    // Um registro por vez nesta venda: a soma nunca passa do valor dela.
    await tx.$queryRaw`SELECT id FROM "reseller_sales" WHERE "resellerId" = ${resellerId} AND "tenantId" = ${tenantId} AND number = ${number} FOR UPDATE`;
    const sale = await tx.resellerSale.findFirst({
      where: { tenantId, resellerId, number },
      select: { id: true, total: true, status: true, disputes: { select: { amount: true } }, reseller: { select: { name: true } } },
    });
    if (!sale) return { ok: false, error: `Não achei a venda nº ${number}.` } as const;
    if (sale.status !== "COMPLETED") return { ok: false, error: "Esta venda já foi cancelada." } as const;
    const left = round2(Number(sale.total) - sale.disputes.reduce((acc, d) => acc + Number(d.amount), 0));
    if (amount > left) return { ok: false, error: `Esta venda só tem ${formatBRL(left)} sem registro de estorno.` } as const;
    if (!(await claimOperation(tx, tenantId, requestKey))) return { ok: false, error: ALREADY_DONE } as const;
    const dispute = await tx.saleDispute.create({
      data: { tenantId, saleId: sale.id, type, amount, reason, createdById: actor.id, createdByName: actor.name },
      select: { id: true },
    });
    return { ok: true, data: { id: dispute.id, description: `Venda nº ${number} de ${sale.reseller.name}, ${formatBRL(amount)}: ${reason}` } } as const;
  });
}

export async function closeDispute(actor: Actor, disputeId: string, resolution: unknown) {
  const parsed = reasonSchema.safeParse(resolution);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Escreva o que foi decidido." } as const;
  const { count } = await prisma.saleDispute.updateMany({
    where: { id: disputeId, tenantId: actor.tenantId, resolvedAt: null },
    data: { resolution: parsed.data, resolvedAt: new Date(), resolvedByName: actor.name },
  });
  return count > 0 ? ({ ok: true } as const) : ({ ok: false, error: "Este registro já foi encerrado. Atualize a tela." } as const);
}

export async function listDisputes(tenantId: string, resellerId: string, take = 20) {
  const rows = await prisma.saleDispute.findMany({
    where: { tenantId, sale: { resellerId } },
    orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
    take,
    include: { sale: { select: { number: true } } },
  });
  return rows.map((d) => ({ ...d, amount: Number(d.amount), number: d.sale.number }));
}
