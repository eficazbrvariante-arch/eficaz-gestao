import { prisma } from "@/lib/prisma";
import { formatBRL } from "@/lib/format";
import { isCapinhaCategory, isPeliculaCategory } from "@/lib/seller-discount-rules";
import type { ReviseSaleInput } from "@/lib/validations/sale";
import {
  reviseSaleLines,
  saleRevisionBlock,
  type RevisionLine,
  type RevisionProduct,
} from "./sale-revision";

const CENT = 0.005;
const round2 = (value: number) => Math.round(value * 100) / 100;

const METHOD_LABELS: Record<string, string> = {
  CASH: "Dinheiro",
  PIX: "Pix",
  DEBIT: "Débito",
  CREDIT: "Crédito",
};

class RevisionError extends Error {}

type PaymentLine = { method: string; amount: number };

const describePayments = (payments: PaymentLine[]) =>
  payments.map((p) => `${METHOD_LABELS[p.method] ?? p.method} ${formatBRL(p.amount)}`).join(" + ");

const paymentsKey = (payments: PaymentLine[]) =>
  payments
    .map((p) => `${p.method}:${round2(p.amount).toFixed(2)}`)
    .sort()
    .join("|");

/**
 * Edição de venda no caixa aberto, por quem vende (pedido do dono, 28/12/2026):
 * troca a forma de pagamento, combina duas e substitui produto. O estoque dos
 * dois produtos, o total, o caixa (calculado dos pagamentos) e o total gasto do
 * cliente mudam juntos, numa transação só. Preço vem sempre do cadastro.
 */
export async function reviseSale(
  actor: { tenantId: string; id: string; name: string },
  saleId: string,
  input: Pick<ReviseSaleInput, "editorId" | "swaps" | "payments">,
  photo: Uint8Array<ArrayBuffer> | null
): Promise<{ ok: true; number: number; editorName: string; summary: string; productsChanged: boolean } | { ok: false; error: string }> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Segura a venda: duas edições ao mesmo tempo não devolvem estoque duas vezes.
        await tx.$queryRaw`SELECT id FROM "sales" WHERE id = ${saleId} AND "tenantId" = ${actor.tenantId} FOR UPDATE`;
        const sale = await tx.sale.findFirst({
          where: { id: saleId, tenantId: actor.tenantId },
          include: {
            items: {
              include: {
                product: { select: { category: { select: { name: true } } } },
                defects: { select: { id: true }, take: 1 },
              },
            },
            payments: true,
            cashRegister: { select: { status: true } },
            commissionPayment: { select: { saleId: true } },
          },
        });
        if (!sale) throw new RevisionError("Venda não encontrada.");
        const block = saleRevisionBlock({
          status: sale.status,
          registerStatus: sale.cashRegister.status,
          methods: sale.payments.map((p) => p.method),
          total: Number(sale.total),
          convenioDiscount: Number(sale.convenioDiscount),
          commissionPaid: sale.commissionPayment !== null,
        });
        if (block) throw new RevisionError(block);

        const editor = await tx.user.findFirst({
          where: { id: input.editorId, tenantId: actor.tenantId, active: true },
          select: { id: true, name: true },
        });
        if (!editor) throw new RevisionError("Colaborador não encontrado. Escolha o nome de novo.");

        const lines: RevisionLine[] = sale.items.map((item) => ({
          itemId: item.id,
          productId: item.productId,
          variantId: item.variantId,
          name: item.nameSnapshot,
          categoryName: item.product.category?.name ?? null,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          discount: Number(item.discount),
        }));

        const products = await tx.product.findMany({
          where: { tenantId: actor.tenantId, id: { in: input.swaps.map((s) => s.productId) } },
          include: { variants: true, category: { select: { name: true } } },
        });
        const swaps = new Map<string, RevisionProduct>();
        const costs = new Map<string, number>();
        for (const swap of input.swaps) {
          const item = sale.items.find((i) => i.id === swap.itemId);
          if (!item) throw new RevisionError("Item não encontrado nesta venda. Atualize a página.");
          if (item.defects.length > 0) {
            throw new RevisionError(`"${item.nameSnapshot}" já teve troca por defeito e não pode ser substituído.`);
          }
          const product = products.find((p) => p.id === swap.productId);
          if (!product || !product.active) throw new RevisionError("O produto novo não está disponível.");
          const variant = swap.variantId ? product.variants.find((v) => v.id === swap.variantId) : null;
          if (variant === undefined || (!variant && product.variants.length > 0)) {
            throw new RevisionError(`Escolha a variação de "${product.name}".`);
          }
          const basePrice = Number(product.promoPrice ?? product.salePrice);
          if (basePrice <= 0) throw new RevisionError(`"${product.name}" está sem preço.`);
          swaps.set(item.id, {
            productId: product.id,
            variantId: variant?.id ?? null,
            name: variant ? `${product.name} (${variant.name})` : product.name,
            categoryName: product.category?.name ?? null,
            unitPrice: round2(basePrice + Number(variant?.priceAdjustment ?? 0)),
          });
          costs.set(item.id, Number(product.costPrice));
        }

        const revision = reviseSaleLines(lines, swaps);
        if (!revision.ok) throw new RevisionError(revision.error);
        const swapped = revision.lines.filter((line) => line.swapped);
        if (
          swapped.length > 0 &&
          sale.protecaoEficazOptedIn &&
          !(revision.lines.some(isCapinhaCategory) && revision.lines.some((l) => isPeliculaCategory(l.categoryName)))
        ) {
          throw new RevisionError("Esta venda tem Proteção Eficaz: precisa continuar com capinha e película.");
        }

        const oldTotal = Number(sale.total);
        // Sem produto trocado o total não muda, nem por arredondamento.
        const newTotal = swapped.length > 0 ? revision.total : oldTotal;
        const before = sale.payments.map((p) => ({ method: p.method as string, amount: Number(p.amount) }));
        const after = input.payments.map((p) => ({ method: p.method, amount: round2(p.amount) }));
        if (after.length > Math.max(2, before.length)) throw new RevisionError("Use no máximo duas formas de pagamento.");
        const paid = round2(after.reduce((sum, p) => sum + p.amount, 0));
        if (Math.abs(paid - newTotal) > CENT) {
          throw new RevisionError(
            `Os pagamentos somam ${formatBRL(paid)}, mas o total da venda é ${formatBRL(newTotal)}.`
          );
        }
        const paymentsChanged = paymentsKey(before) !== paymentsKey(after);
        if (swapped.length === 0 && !paymentsChanged) throw new RevisionError("Nada foi alterado.");

        for (const line of swapped) {
          const old = sale.items.find((i) => i.id === line.itemId)!;
          await tx.saleItem.update({
            where: { id: line.itemId },
            data: {
              productId: line.productId,
              variantId: line.variantId,
              nameSnapshot: line.name,
              unitPrice: line.unitPrice,
              unitCost: costs.get(line.itemId) ?? 0,
              discount: line.discount,
              total: line.total,
            },
          });
          const moves = [
            { ...old, type: "CANCEL_RETURN" as const, quantity: old.quantity },
            { ...line, type: "SALE" as const, quantity: -line.quantity },
          ];
          for (const move of moves) {
            await tx.product.update({
              where: { id: move.productId },
              data: { stockQty: { increment: move.quantity } },
            });
            if (move.variantId) {
              await tx.productVariant.update({
                where: { id: move.variantId },
                data: { stockQty: { increment: move.quantity } },
              });
            }
            await tx.stockMovement.create({
              data: {
                tenantId: actor.tenantId,
                productId: move.productId,
                type: move.type,
                quantity: move.quantity,
                reason: `Produto trocado na edição da venda #${sale.number}`,
                userId: actor.id,
                saleId: sale.id,
              },
            });
          }
        }

        if (paymentsChanged) {
          await tx.payment.deleteMany({ where: { saleId: sale.id } });
          await tx.payment.createMany({ data: input.payments.map((p) => ({ saleId: sale.id, method: p.method, amount: round2(p.amount) })) });
        }

        // Troco: o dinheiro entregue não muda; o que sobra da parte em dinheiro vira troco.
        const cashPortion = round2(after.filter((p) => p.method === "CASH").reduce((sum, p) => sum + p.amount, 0));
        const cashReceived =
          cashPortion > 0 && sale.cashReceived !== null ? Math.max(Number(sale.cashReceived), cashPortion) : null;

        await tx.sale.update({
          where: { id: sale.id },
          data: {
            ...(swapped.length > 0 && {
              subtotal: revision.subtotal,
              discount: revision.discount,
              total: newTotal,
              costTotal: round2(
                sale.items.reduce(
                  (sum, item) => sum + (swapped.some((l) => l.itemId === item.id) ? costs.get(item.id)! : Number(item.unitCost)) * item.quantity,
                  0
                )
              ),
            }),
            cashReceived,
            changeAmount: cashReceived === null ? 0 : round2(cashReceived - cashPortion),
            editedAt: new Date(),
            editedById: editor.id,
          },
        });
        if (sale.customerId && Math.abs(newTotal - oldTotal) > CENT) {
          await tx.customer.update({
            where: { id: sale.customerId },
            data: { totalSpent: { increment: round2(newTotal - oldTotal) } },
          });
        }

        const summary = [
          ...swapped.map((line) => {
            const old = lines.find((l) => l.itemId === line.itemId)!;
            return `Produto: ${old.name} → ${line.name}`;
          }),
          ...(paymentsChanged ? [`Pagamento: ${describePayments(before)} → ${describePayments(after)}`] : []),
          ...(Math.abs(newTotal - oldTotal) > CENT ? [`Total: ${formatBRL(oldTotal)} → ${formatBRL(newTotal)}`] : []),
          // O nome é escolhido numa lista, sem senha: o login aberto fica registrado junto.
          ...(editor.id !== actor.id ? [`Login aberto: ${actor.name}`] : []),
        ].join("\n");
        await tx.saleEdit.create({
          data: { tenantId: actor.tenantId, saleId: sale.id, userId: editor.id, userName: editor.name, summary, photo },
        });

        return { ok: true as const, number: sale.number, editorName: editor.name, summary, productsChanged: swapped.length > 0 };
      },
      { timeout: 15_000 }
    );
  } catch (error) {
    if (error instanceof RevisionError) return { ok: false, error: error.message };
    console.error("Falha ao editar a venda", error);
    return { ok: false, error: "Não foi possível salvar a edição. Nada foi alterado. Tente de novo." };
  }
}
