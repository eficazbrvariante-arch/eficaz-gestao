import { prisma } from "@/lib/prisma";
import { formatBRL } from "@/lib/format";
import type { PaymentMethod } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import {
  displayItemPriceSchema,
  displayLoadSchema,
  displayReturnSchema,
  displaySettlementSchema,
  type DisplaySettlementInput,
} from "@/lib/validations/display";
import {
  lineCommission,
  resellerGeneralRule,
  resolveCommissionRule,
  type CommissionKind,
  type CommissionRule,
} from "./commission";

/**
 * Expositores em consignação.
 *
 * A mercadoria nunca deixa de ser da loja: a carga tira do estoque da loja e
 * passa para o saldo do expositor (`DisplayItem`), o recolhimento devolve, e o
 * acerto apura o que foi vendido no ponto (saldo − contagem da visita),
 * desconta a comissão do revendedor e registra o valor a receber. Recebido em
 * dinheiro, vira um suprimento no caixa aberto — entra na conferência da gaveta
 * como qualquer outro dinheiro que chega no balcão.
 */

type Actor = { id: string; name: string; tenantId: string };
type Tx = Prisma.TransactionClient;

export type ServiceResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

class DisplayError extends Error {}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

/** Próximo código livre no formato `EXP-001`, a partir do maior já usado. */
export async function suggestNextDisplayCode(tenantId: string) {
  const displays = await prisma.display.findMany({ where: { tenantId }, select: { code: true } });
  const max = displays.reduce((acc, d) => {
    const match = /^EXP-(\d+)$/i.exec(d.code);
    return match ? Math.max(acc, Number(match[1])) : acc;
  }, 0);
  return `EXP-${String(max + 1).padStart(3, "0")}`;
}

async function findDisplay(tx: Tx, tenantId: string, displayId: string) {
  const display = await tx.display.findFirst({
    where: { id: displayId, tenantId },
    include: {
      reseller: {
        select: { id: true, name: true, commissionType: true, commissionPercent: true, commissionFixed: true },
      },
    },
  });
  if (!display) throw new DisplayError("Expositor não encontrado.");
  if (display.status === "RETIRED") throw new DisplayError("Este expositor está aposentado.");
  return display;
}

/** Lança o dinheiro recebido num acerto no caixa aberto, como suprimento. */
async function recordCashReceipt(
  tx: Tx,
  actor: Actor,
  amount: number,
  description: string
): Promise<string> {
  const register = await tx.cashRegister.findFirst({
    where: { tenantId: actor.tenantId, status: "OPEN" },
    orderBy: { openedAt: "desc" },
    select: { id: true },
  });
  if (!register) {
    throw new DisplayError(
      "Abra o caixa para receber em dinheiro — ou escolha Pix/cartão, ou deixe a receber."
    );
  }
  const movement = await tx.cashMovement.create({
    data: {
      tenantId: actor.tenantId,
      cashRegisterId: register.id,
      type: "SUPPLY",
      amount,
      description,
      performedById: actor.id,
      userId: actor.id,
    },
    select: { id: true },
  });
  return movement.id;
}

async function run<T>(fn: () => Promise<T>): Promise<ServiceResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof DisplayError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Carga: sai do estoque da loja e entra no saldo do expositor. */
export async function loadDisplay(actor: Actor, displayId: string, input: unknown) {
  const parsed = displayLoadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, quantity, unitPrice, saveAsResellerPrice } = parsed.data;

  return run(() =>
    prisma.$transaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      if (saveAsResellerPrice && !display.reseller) {
        throw new DisplayError("Este expositor não está em nenhum revendedor para guardar o preço.");
      }
      const product = await tx.product.findFirst({
        where: { id: productId, tenantId: actor.tenantId },
        select: { id: true, name: true, stockQty: true },
      });
      if (!product) throw new DisplayError("Produto não encontrado.");

      // Baixa condicional: dois envios simultâneos nunca deixam o estoque negativo.
      const updated = await tx.product.updateMany({
        where: { id: product.id, tenantId: actor.tenantId, stockQty: { gte: quantity } },
        data: { stockQty: { decrement: quantity } },
      });
      if (updated.count === 0) {
        throw new DisplayError(
          `Estoque insuficiente de ${product.name}: a loja tem ${product.stockQty} un.`
        );
      }

      await tx.stockMovement.create({
        data: {
          tenantId: actor.tenantId,
          productId: product.id,
          type: "OUT",
          quantity,
          reason: `Carga do expositor ${display.code}`,
          userId: actor.id,
        },
      });
      await tx.displayItem.upsert({
        where: { displayId_productId: { displayId: display.id, productId: product.id } },
        create: {
          tenantId: actor.tenantId,
          displayId: display.id,
          productId: product.id,
          quantity,
          unitPrice,
        },
        update: { quantity: { increment: quantity }, unitPrice },
      });
      if (saveAsResellerPrice && display.reseller) {
        await tx.resellerProductPrice.upsert({
          where: {
            resellerId_productId: { resellerId: display.reseller.id, productId: product.id },
          },
          create: {
            tenantId: actor.tenantId,
            resellerId: display.reseller.id,
            productId: product.id,
            price: unitPrice,
          },
          update: { price: unitPrice },
        });
      }
      await tx.displayMovement.create({
        data: {
          tenantId: actor.tenantId,
          displayId: display.id,
          productId: product.id,
          type: "LOAD",
          quantity,
          unitPrice,
          userId: actor.id,
        },
      });
      return { description: `${quantity}x ${product.name} → ${display.code}` };
    })
  );
}

/**
 * Muda o preço de um produto que já está no expositor (vale para o que ainda
 * não foi vendido — o próximo acerto usa o preço novo). Opcionalmente grava
 * como o preço combinado com o revendedor, para as próximas cargas.
 */
export async function updateDisplayItemPrice(actor: Actor, displayId: string, input: unknown) {
  const parsed = displayItemPriceSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, unitPrice, saveAsResellerPrice } = parsed.data;

  return run(() =>
    prisma.$transaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      if (saveAsResellerPrice && !display.reseller) {
        throw new DisplayError("Este expositor não está em nenhum revendedor para guardar o preço.");
      }
      const item = await tx.displayItem.findUnique({
        where: { displayId_productId: { displayId: display.id, productId } },
        include: { product: { select: { name: true } } },
      });
      if (!item || item.quantity <= 0) throw new DisplayError("Este produto não está no expositor.");

      const previous = Number(item.unitPrice);
      await tx.displayItem.update({ where: { id: item.id }, data: { unitPrice } });
      if (saveAsResellerPrice && display.reseller) {
        await tx.resellerProductPrice.upsert({
          where: { resellerId_productId: { resellerId: display.reseller.id, productId } },
          create: { tenantId: actor.tenantId, resellerId: display.reseller.id, productId, price: unitPrice },
          update: { price: unitPrice },
        });
      }
      return {
        description: `${display.code}: preço de ${item.product.name} ${formatBRL(previous)} → ${formatBRL(unitPrice)}`,
      };
    })
  );
}

/** Recolhimento: volta do expositor para o estoque da loja. */
export async function returnFromDisplay(actor: Actor, displayId: string, input: unknown) {
  const parsed = displayReturnSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, quantity } = parsed.data;

  return run(() =>
    prisma.$transaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      const item = await tx.displayItem.findUnique({
        where: { displayId_productId: { displayId: display.id, productId } },
        include: { product: { select: { name: true } } },
      });
      if (!item || item.quantity < quantity) {
        throw new DisplayError(
          `O expositor só tem ${item?.quantity ?? 0} un. deste produto para recolher.`
        );
      }

      await tx.displayItem.update({
        where: { id: item.id },
        data: { quantity: { decrement: quantity } },
      });
      await tx.product.update({
        where: { id: productId },
        data: { stockQty: { increment: quantity } },
      });
      await tx.stockMovement.create({
        data: {
          tenantId: actor.tenantId,
          productId,
          type: "IN",
          quantity,
          reason: `Recolhido do expositor ${display.code}`,
          userId: actor.id,
        },
      });
      await tx.displayMovement.create({
        data: {
          tenantId: actor.tenantId,
          displayId: display.id,
          productId,
          type: "RETURN",
          quantity,
          unitPrice: item.unitPrice,
          userId: actor.id,
        },
      });
      return { description: `${quantity}x ${item.product.name} ← ${display.code}` };
    })
  );
}

/**
 * Acerto da visita. Para cada produto, a contagem do que sobrou no expositor;
 * produto não informado é tratado como "não mexeu" (nada vendido).
 */
export async function settleDisplay(
  actor: Actor,
  displayId: string,
  input: DisplaySettlementInput
) {
  const parsed = displaySettlementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const paymentMethod = parsed.data.paymentMethod || null;

  return run(() =>
    prisma.$transaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      const items = await tx.displayItem.findMany({
        where: { displayId: display.id },
        include: { product: { select: { name: true } } },
      });
      const countByProduct = new Map(parsed.data.counts.map((c) => [c.productId, c.remaining]));

      const sold: { item: (typeof items)[number]; quantity: number }[] = [];
      for (const item of items) {
        const remaining = countByProduct.get(item.productId) ?? item.quantity;
        if (remaining > item.quantity) {
          throw new DisplayError(
            `${item.product.name}: a contagem (${remaining}) é maior que o saldo do expositor (${item.quantity}). Se levou mais mercadoria, registre uma carga antes.`
          );
        }
        if (remaining < item.quantity) sold.push({ item, quantity: item.quantity - remaining });
      }

      const grossAmount = round2(
        sold.reduce((acc, s) => acc + s.quantity * Number(s.item.unitPrice), 0)
      );
      // Comissão produto a produto (ver `commission.ts`): combinada com o
      // revendedor → padrão do produto → geral do revendedor.
      const rules = await loadCommissionRules(
        tx,
        actor.tenantId,
        display.reseller?.id ?? null,
        sold.map((s) => s.item.productId)
      );
      const generalRule = resellerGeneralRule(display.reseller);
      const soldWithCommission = sold.map((s) => {
        const { rule } = resolveCommissionRule({
          resellerProduct: rules.resellerProduct.get(s.item.productId) ?? null,
          defaultProduct: rules.defaultProduct.get(s.item.productId) ?? null,
          reseller: generalRule,
        });
        return { ...s, rule, commission: lineCommission(rule, Number(s.item.unitPrice), s.quantity) };
      });
      const commissionAmount = round2(soldWithCommission.reduce((acc, s) => acc + s.commission, 0));
      // Histórico: % geral do revendedor no momento (0 quando a geral é R$ fixo).
      // O valor que vale é `commissionAmount`, somado linha a linha.
      const commissionPercent = generalRule.type === "PERCENT" ? generalRule.value : 0;
      const netAmount = round2(grossAmount - commissionAmount);
      const itemsSold = sold.reduce((acc, s) => acc + s.quantity, 0);

      const paid = !!paymentMethod || netAmount === 0;
      const cashMovementId =
        paymentMethod === "CASH" && netAmount > 0
          ? await recordCashReceipt(
              tx,
              actor,
              netAmount,
              `Acerto expositor ${display.code}${display.reseller ? ` — ${display.reseller.name}` : ""}`
            )
          : null;

      const settlement = await tx.displaySettlement.create({
        data: {
          tenantId: actor.tenantId,
          displayId: display.id,
          resellerId: display.reseller?.id ?? null,
          grossAmount,
          commissionPercent,
          commissionAmount,
          netAmount,
          itemsSold,
          paymentMethod: netAmount > 0 ? (paymentMethod as PaymentMethod | null) : null,
          paidAt: paid ? new Date() : null,
          cashMovementId,
          notes: parsed.data.notes || null,
          userId: actor.id,
        },
      });

      for (const s of soldWithCommission) {
        await tx.displayItem.update({
          where: { id: s.item.id },
          data: { quantity: { decrement: s.quantity } },
        });
        await tx.displayMovement.create({
          data: {
            tenantId: actor.tenantId,
            displayId: display.id,
            productId: s.item.productId,
            type: "SOLD",
            quantity: s.quantity,
            unitPrice: s.item.unitPrice,
            commissionType: s.rule.type,
            commissionValue: s.rule.value,
            commissionAmount: s.commission,
            settlementId: settlement.id,
            userId: actor.id,
          },
        });
      }

      return {
        settlementId: settlement.id,
        description: `${display.code}: ${itemsSold} un. vendidas, ${formatBRL(grossAmount)} bruto, ${formatBRL(netAmount)} líquido${paid ? "" : " (a receber)"}`,
      };
    })
  );
}

/** Regras de comissão por produto (combinada com o revendedor e padrão). */
async function loadCommissionRules(
  tx: Tx | typeof prisma,
  tenantId: string,
  resellerId: string | null,
  productIds: string[]
) {
  const [defaults, perReseller] = await Promise.all([
    tx.resellerDefaultCommission.findMany({
      where: { tenantId, productId: { in: productIds } },
      select: { productId: true, type: true, value: true },
    }),
    resellerId
      ? tx.resellerProductCommission.findMany({
          where: { tenantId, resellerId, productId: { in: productIds } },
          select: { productId: true, type: true, value: true },
        })
      : Promise.resolve([]),
  ]);
  const toMap = (rows: { productId: string; type: CommissionKind; value: unknown }[]) =>
    new Map<string, CommissionRule>(rows.map((r) => [r.productId, { type: r.type, value: Number(r.value) }]));
  return { defaultProduct: toMap(defaults), resellerProduct: toMap(perReseller) };
}

/**
 * Regra de comissão que vale hoje para cada produto de um expositor — a mesma
 * que o acerto vai usar. Para a prévia na tela de visita.
 */
export async function resolveDisplayCommissionRules(
  tenantId: string,
  reseller: Parameters<typeof resellerGeneralRule>[0] & { id: string } | null,
  productIds: string[]
) {
  const rules = await loadCommissionRules(prisma, tenantId, reseller?.id ?? null, productIds);
  const generalRule = resellerGeneralRule(reseller);
  return new Map(
    productIds.map((productId) => [
      productId,
      resolveCommissionRule({
        resellerProduct: rules.resellerProduct.get(productId) ?? null,
        defaultProduct: rules.defaultProduct.get(productId) ?? null,
        reseller: generalRule,
      }),
    ])
  );
}

/** Recebe um acerto que ficou "a receber". */
export async function receiveSettlement(
  actor: Actor,
  settlementId: string,
  paymentMethod: PaymentMethod
) {
  return run(() =>
    prisma.$transaction(async (tx) => {
      const settlement = await tx.displaySettlement.findFirst({
        where: { id: settlementId, tenantId: actor.tenantId },
        include: { display: { select: { code: true } }, reseller: { select: { name: true } } },
      });
      if (!settlement) throw new DisplayError("Acerto não encontrado.");
      if (settlement.paidAt) throw new DisplayError("Este acerto já foi recebido.");

      const netAmount = Number(settlement.netAmount);
      const cashMovementId =
        paymentMethod === "CASH"
          ? await recordCashReceipt(
              tx,
              actor,
              netAmount,
              `Acerto expositor ${settlement.display.code}${settlement.reseller ? ` — ${settlement.reseller.name}` : ""}`
            )
          : null;

      // Condicional em `paidAt: null`: dois cliques não recebem duas vezes.
      const updated = await tx.displaySettlement.updateMany({
        where: { id: settlement.id, paidAt: null },
        data: { paidAt: new Date(), paymentMethod, cashMovementId },
      });
      if (updated.count === 0) throw new DisplayError("Este acerto já foi recebido.");

      return {
        description: `${settlement.display.code}: ${formatBRL(netAmount)} recebido`,
      };
    })
  );
}

/** Números do painel: mercadoria parada nos expositores e o que falta receber. */
export async function getDisplaysOverview(tenantId: string) {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const [displays, pending, monthSales, resellerCounts] = await Promise.all([
    prisma.display.findMany({
      where: { tenantId },
      include: {
        reseller: { select: { id: true, name: true, status: true } },
        items: { select: { quantity: true, unitPrice: true, product: { select: { costPrice: true } } } },
        settlements: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { createdAt: true },
        },
      },
      orderBy: { code: "asc" },
    }),
    prisma.displaySettlement.aggregate({
      where: { tenantId, paidAt: null },
      _sum: { netAmount: true },
      _count: true,
    }),
    prisma.displaySettlement.aggregate({
      where: { tenantId, createdAt: { gte: monthStart } },
      _sum: { grossAmount: true, netAmount: true, itemsSold: true },
    }),
    prisma.reseller.groupBy({ by: ["status"], where: { tenantId }, _count: true }),
  ]);

  const now = Date.now();
  const rows = displays.map((d) => {
    const units = d.items.reduce((acc, i) => acc + i.quantity, 0);
    const retailValue = d.items.reduce((acc, i) => acc + i.quantity * Number(i.unitPrice), 0);
    const costValue = d.items.reduce(
      (acc, i) => acc + i.quantity * Number(i.product.costPrice),
      0
    );
    return {
      id: d.id,
      code: d.code,
      name: d.name,
      status: d.status,
      location: d.location,
      reseller: d.reseller,
      units,
      retailValue: round2(retailValue),
      costValue: round2(costValue),
      lastSettlementAt: d.settlements[0]?.createdAt ?? null,
      daysSinceSettlement: d.settlements[0]
        ? Math.floor((now - d.settlements[0].createdAt.getTime()) / 86_400_000)
        : null,
    };
  });

  return {
    displays: rows,
    totals: {
      retailValue: round2(rows.reduce((acc, r) => acc + r.retailValue, 0)),
      costValue: round2(rows.reduce((acc, r) => acc + r.costValue, 0)),
      units: rows.reduce((acc, r) => acc + r.units, 0),
      pendingAmount: Number(pending._sum.netAmount ?? 0),
      pendingCount: pending._count,
      monthGross: Number(monthSales._sum.grossAmount ?? 0),
      monthNet: Number(monthSales._sum.netAmount ?? 0),
      monthItems: monthSales._sum.itemsSold ?? 0,
    },
    resellerCounts: Object.fromEntries(resellerCounts.map((r) => [r.status, r._count])) as Partial<
      Record<"PROSPECT" | "NEGOTIATING" | "ACTIVE" | "INACTIVE", number>
    >,
  };
}

// ---------------------------------------------------------------------------
// Tabelas de preço. Ordem de prioridade na carga: preço combinado com o
// revendedor → preço padrão de revendedor → preço de venda da loja.
// ---------------------------------------------------------------------------

export type PricedProduct = {
  id: string;
  name: string;
  costPrice: number;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  resellerPrice: number | null;
  /** Comissão padrão do produto (todos os revendedores). */
  defaultCommission: CommissionRule | null;
  /** Comissão combinada com o revendedor pedido em `listPricedProducts`. */
  resellerCommission: CommissionRule | null;
};

/** Preço sugerido para a carga, seguindo a prioridade acima. */
export function suggestedResellerPrice(p: Pick<PricedProduct, "salePrice" | "defaultPrice" | "resellerPrice">) {
  return p.resellerPrice ?? p.defaultPrice ?? p.salePrice;
}

/** Produtos ativos da loja com os preços de revenda já resolvidos. */
export async function listPricedProducts(
  tenantId: string,
  options: { resellerId?: string | null; onlyInStock?: boolean } = {}
): Promise<PricedProduct[]> {
  const products = await prisma.product.findMany({
    where: {
      tenantId,
      active: true,
      ...(options.onlyInStock && { stockQty: { gt: 0 } }),
    },
    select: {
      id: true,
      name: true,
      costPrice: true,
      salePrice: true,
      stockQty: true,
      resellerDefaultPrice: { select: { price: true } },
      resellerDefaultCommission: { select: { type: true, value: true } },
      ...(options.resellerId && {
        resellerPrices: { where: { resellerId: options.resellerId }, select: { price: true } },
        resellerCommissions: {
          where: { resellerId: options.resellerId },
          select: { type: true, value: true },
        },
      }),
    },
    orderBy: { name: "asc" },
  });
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    costPrice: Number(p.costPrice),
    salePrice: Number(p.salePrice),
    stockQty: p.stockQty,
    defaultPrice: p.resellerDefaultPrice ? Number(p.resellerDefaultPrice.price) : null,
    resellerPrice:
      "resellerPrices" in p && Array.isArray(p.resellerPrices) && p.resellerPrices[0]
        ? Number(p.resellerPrices[0].price)
        : null,
    defaultCommission: p.resellerDefaultCommission
      ? { type: p.resellerDefaultCommission.type, value: Number(p.resellerDefaultCommission.value) }
      : null,
    resellerCommission:
      "resellerCommissions" in p && Array.isArray(p.resellerCommissions) && p.resellerCommissions[0]
        ? { type: p.resellerCommissions[0].type, value: Number(p.resellerCommissions[0].value) }
        : null,
  }));
}

/** Grava (ou apaga, com `price` nulo) o preço padrão de revendedor de um produto. */
export async function setDefaultResellerPrice(tenantId: string, productId: string, price: number | null) {
  const product = await prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } });
  if (!product) return { ok: false, error: "Produto não encontrado." } as const;
  if (price === null) {
    await prisma.resellerDefaultPrice.deleteMany({ where: { productId, tenantId } });
  } else {
    await prisma.resellerDefaultPrice.upsert({
      where: { productId },
      create: { tenantId, productId, price },
      update: { price },
    });
  }
  return { ok: true } as const;
}

/** Grava (ou apaga, com `price` nulo) o preço combinado com um revendedor. */
export async function setResellerProductPrice(
  tenantId: string,
  resellerId: string,
  productId: string,
  price: number | null
) {
  const [reseller, product] = await Promise.all([
    prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { id: true } }),
    prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }),
  ]);
  if (!reseller || !product) return { ok: false, error: "Revendedor ou produto não encontrado." } as const;
  if (price === null) {
    await prisma.resellerProductPrice.deleteMany({ where: { resellerId, productId, tenantId } });
  } else {
    await prisma.resellerProductPrice.upsert({
      where: { resellerId_productId: { resellerId, productId } },
      create: { tenantId, resellerId, productId, price },
      update: { price },
    });
  }
  return { ok: true } as const;
}

/** Grava (ou apaga, com `rule` nula) a comissão padrão de um produto. */
export async function setDefaultResellerCommission(
  tenantId: string,
  productId: string,
  rule: CommissionRule | null
) {
  const product = await prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } });
  if (!product) return { ok: false, error: "Produto não encontrado." } as const;
  if (rule === null) {
    await prisma.resellerDefaultCommission.deleteMany({ where: { productId, tenantId } });
  } else {
    await prisma.resellerDefaultCommission.upsert({
      where: { productId },
      create: { tenantId, productId, type: rule.type, value: rule.value },
      update: { type: rule.type, value: rule.value },
    });
  }
  return { ok: true } as const;
}

/** Grava (ou apaga, com `rule` nula) a comissão combinada com um revendedor para um produto. */
export async function setResellerProductCommission(
  tenantId: string,
  resellerId: string,
  productId: string,
  rule: CommissionRule | null
) {
  const [reseller, product] = await Promise.all([
    prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { id: true } }),
    prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }),
  ]);
  if (!reseller || !product) return { ok: false, error: "Revendedor ou produto não encontrado." } as const;
  if (rule === null) {
    await prisma.resellerProductCommission.deleteMany({ where: { resellerId, productId, tenantId } });
  } else {
    await prisma.resellerProductCommission.upsert({
      where: { resellerId_productId: { resellerId, productId } },
      create: { tenantId, resellerId, productId, type: rule.type, value: rule.value },
      update: { type: rule.type, value: rule.value },
    });
  }
  return { ok: true } as const;
}
