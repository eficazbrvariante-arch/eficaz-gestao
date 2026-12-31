import { longTransaction } from "@/lib/long-transaction";
import { prisma } from "@/lib/prisma";
import { stockCheckSchema } from "@/lib/validations/br-mobile";
import { round2 } from "@/modules/displays/transfer";
import { ALREADY_DONE, claimOperation } from "@/modules/finance/operation-key";

/**
 * Conferência da mochila: compara o que o sistema espera com o que foi contado.
 * Só registra. Baixar uma falta é outra ação (perda ou venda), para nada sair
 * do estoque nem virar cobrança duas vezes.
 */
type Actor = { id: string; name: string; tenantId: string };

export async function saveStockCheck(actor: Actor, resellerId: string, input: unknown, requestKey?: string) {
  const parsed = stockCheckSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  const { tenantId } = actor;
  return longTransaction(async (tx) => {
    const backpack = await tx.display.findFirst({
      where: { tenantId, resellerId, channel: "MOBILE" },
      select: {
        reseller: { select: { name: true, mobileCode: true } },
        items: { where: { quantity: { gt: 0 } }, include: { product: { select: { name: true, costPrice: true } } } },
      },
    });
    if (!backpack?.reseller) return { ok: false, error: "Mochila não encontrada." } as const;
    const counted = new Map(parsed.data.items.map((i) => [i.productId, i]));
    if (counted.size !== backpack.items.length || backpack.items.some((i) => !counted.has(i.productId))) {
      return { ok: false, error: "A mochila mudou durante a contagem. Abra a conferência de novo." } as const;
    }
    if (!(await claimOperation(tx, tenantId, requestKey))) return { ok: false, error: ALREADY_DONE } as const;
    const items = backpack.items.map((i) => {
      const { found, reason } = counted.get(i.productId)!;
      return {
        productId: i.productId, name: i.product.name, expected: i.quantity, found, costPrice: i.product.costPrice, unitPrice: i.unitPrice,
        classification: found < i.quantity ? (reason ?? "INVESTIGATING") : found > i.quantity ? "SURPLUS" : null,
      };
    });
    const check = await tx.stockCheck.create({
      data: { tenantId, resellerId, notes: parsed.data.notes || null, createdById: actor.id, createdByName: actor.name, items: { create: items } },
      select: { id: true },
    });
    const missing = items.reduce((acc, i) => acc + Math.max(0, i.expected - i.found), 0);
    const surplus = items.reduce((acc, i) => acc + Math.max(0, i.found - i.expected), 0);
    const who = `${backpack.reseller.mobileCode} — ${backpack.reseller.name}`;
    return {
      ok: true,
      data: { id: check.id, missing, surplus, description: `${who}: faltaram ${missing} un. e sobraram ${surplus} un.` },
    } as const;
  });
}

export async function listStockChecks(tenantId: string, resellerId: string, take = 5) {
  const rows = await prisma.stockCheck.findMany({
    where: { tenantId, resellerId }, orderBy: { createdAt: "desc" }, take, include: { items: { orderBy: { name: "asc" } } },
  });
  return rows.map((c) => {
    const differences = c.items
      .filter((i) => i.found !== i.expected)
      .map((i) => ({
        id: i.id, name: i.name, expected: i.expected, found: i.found, classification: i.classification,
        cost: round2((i.found - i.expected) * Number(i.costPrice)), retail: round2((i.found - i.expected) * Number(i.unitPrice)),
      }));
    return { id: c.id, createdAt: c.createdAt, createdByName: c.createdByName, notes: c.notes, products: c.items.length, differences };
  });
}
