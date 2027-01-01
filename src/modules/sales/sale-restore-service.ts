import { prisma } from "@/lib/prisma";
import { formatBRL } from "@/lib/format";
import { currentSaleCreditCents } from "@/modules/customers/customer-service";

/** Pagamentos que voltam sozinhos: os outros criam dívida ou limite, que o cancelamento já desfez. */
const RESTORABLE_METHODS = ["CASH", "PIX", "DEBIT", "CREDIT", "STORE_CREDIT"];

/** `ORIGINAL`: volta como foi vendida. `STORE_CREDIT`: o total passa a sair do crédito de loja do cliente. */
export type RestorePayWith = "ORIGINAL" | "STORE_CREDIT";

export type RestoreSaleResult =
  | { ok: true; number: number; customerId: string | null; total: number; summary: string }
  | { ok: false; error: string };

class RestoreError extends Error {}

/**
 * Desfaz o cancelamento de uma venda (só ADMIN, checado na action): o estoque
 * sai de novo, o total gasto do cliente volta e o crédito que o cancelamento
 * gerou é retirado. Tudo numa transação: se algo não puder voltar, nada muda.
 */
export async function restoreCancelledSale(
  actor: { tenantId: string; id: string; name: string },
  saleId: string,
  input: { payWith: RestorePayWith; reason: string }
): Promise<RestoreSaleResult> {
  const { tenantId } = actor;
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Segura a venda: dois cliques não baixam o estoque duas vezes.
        await tx.$queryRaw`SELECT id FROM "sales" WHERE id = ${saleId} AND "tenantId" = ${tenantId} FOR UPDATE`;
        const sale = await tx.sale.findFirst({
          where: { id: saleId, tenantId },
          include: {
            items: true,
            payments: true,
            itemDefects: { select: { id: true }, take: 1 },
            convenioRedemption: { select: { id: true } },
          },
        });
        if (!sale) throw new RestoreError("Venda não encontrada.");
        if (sale.status !== "CANCELLED") throw new RestoreError("Esta venda não está cancelada.");
        if (sale.itemDefects.length > 0) {
          throw new RestoreError("Esta venda tem troca por defeito registrada. Lance uma venda nova.");
        }
        if (sale.convenioRedemption || sale.payments.some((p) => !RESTORABLE_METHODS.includes(p.method))) {
          throw new RestoreError("Venda com fiado, Crédito Eficaz ou convênio não pode ser reativada. Lance uma venda nova.");
        }
        const total = Number(sale.total);
        const usesCredit = input.payWith === "STORE_CREDIT";
        if (usesCredit && !sale.customerId) throw new RestoreError("Esta venda não tem cliente, então não há crédito para usar.");
        if (usesCredit && sale.payments.some((p) => p.method === "STORE_CREDIT")) {
          throw new RestoreError("Esta venda já tinha usado crédito de loja. Reative com o pagamento original.");
        }

        const quantityByProduct = new Map<string, number>();
        for (const item of sale.items) {
          quantityByProduct.set(item.productId, (quantityByProduct.get(item.productId) ?? 0) + item.quantity);
          if (!item.variantId) continue;
          const variant = await tx.productVariant.updateMany({
            where: { id: item.variantId, stockQty: { gte: item.quantity } },
            data: { stockQty: { decrement: item.quantity } },
          });
          if (variant.count === 0) throw new RestoreError(`Estoque insuficiente de "${item.nameSnapshot}".`);
        }
        for (const [productId, quantity] of quantityByProduct) {
          const product = await tx.product.updateMany({
            where: { id: productId, tenantId, stockQty: { gte: quantity } },
            data: { stockQty: { decrement: quantity } },
          });
          if (product.count === 0) {
            const name = sale.items.find((item) => item.productId === productId)!.nameSnapshot;
            throw new RestoreError(`Estoque insuficiente de "${name}".`);
          }
          await tx.stockMovement.create({
            data: {
              tenantId,
              productId,
              type: "SALE",
              quantity: -quantity,
              reason: `Cancelamento desfeito da venda #${sale.number}`,
              userId: actor.id,
              saleId: sale.id,
            },
          });
        }

        if (sale.customerId) {
          const takeCredit = async (amount: number, type: "ADJUSTED_REMOVE" | "REDEEMED", reason: string) => {
            const updated = await tx.customer.updateMany({
              where: { id: sale.customerId!, tenantId, creditBalance: { gte: amount } },
              data: { creditBalance: { decrement: amount } },
            });
            if (updated.count === 0) {
              throw new RestoreError(
                type === "REDEEMED"
                  ? `O cliente não tem ${formatBRL(amount)} de crédito de loja.`
                  : `O cliente já usou o crédito que este cancelamento gerou (${formatBRL(amount)}).`
              );
            }
            await tx.customerCreditMovement.create({
              data: { tenantId, customerId: sale.customerId!, type, amount, saleId: sale.id, userId: actor.id, reason },
            });
          };
          const generated = (await currentSaleCreditCents(tx, tenantId, sale.customerId, sale.id)) / 100;
          if (generated > 0) {
            await takeCredit(generated, "ADJUSTED_REMOVE", `Cancelamento desfeito da venda #${sale.number}`);
          }
          if (usesCredit && total > 0) {
            await takeCredit(total, "REDEEMED", `Usado como pagamento na venda #${sale.number}`);
          }
          await tx.customer.update({
            where: { id: sale.customerId },
            data: { totalSpent: { increment: sale.total } },
          });
        }

        if (usesCredit) {
          await tx.payment.deleteMany({ where: { saleId: sale.id } });
          await tx.payment.create({ data: { saleId: sale.id, method: "STORE_CREDIT", amount: sale.total } });
        }
        await tx.sale.update({
          where: { id: sale.id },
          data: {
            status: "COMPLETED",
            cancelledAt: null,
            cancelledById: null,
            cancelReason: null,
            editedAt: new Date(),
            editedById: actor.id,
            ...(usesCredit && { cashReceived: null, changeAmount: 0 }),
          },
        });

        const summary = [
          "Cancelamento desfeito",
          ...(sale.cancelReason ? [`Motivo que estava no cancelamento: ${sale.cancelReason}`] : []),
          ...(usesCredit ? [`Pagamento: passou para Crédito de loja ${formatBRL(total)}`] : []),
          `Motivo: ${input.reason}`,
        ].join("\n");
        await tx.saleEdit.create({
          data: { tenantId, saleId: sale.id, userId: actor.id, userName: actor.name, summary },
        });
        return { ok: true as const, number: sale.number, customerId: sale.customerId, total, summary };
      },
      { maxWait: 10_000, timeout: 15_000 }
    );
  } catch (error) {
    if (error instanceof RestoreError) return { ok: false, error: error.message };
    console.error("Falha ao desfazer o cancelamento", error);
    return { ok: false, error: "Não foi possível desfazer o cancelamento. Nada foi alterado. Tente de novo." };
  }
}
