import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { resellerSaleSchema } from "@/lib/validations/display";
import { resolveItemTransfers } from "@/modules/displays/display-service";
import { gainMargin, round2, summarizeLines, unitGain } from "@/modules/displays/transfer";
import { currentMonthStartISO, monthRange } from "@/lib/format";

/**
 * PDV do Portal do Representante e o administrativo do revendedor.
 *
 * Tudo aqui recebe `tenantId` + `resellerId` da sessão (nunca do navegador)
 * e filtra por eles: um revendedor só enxerga e mexe no próprio ponto.
 *
 * A venda baixa na hora o saldo do expositor (`DisplayItem.quantity`), com
 * baixa condicional — nunca vende o que não tem. O preço e o repasse vêm do
 * servidor, nunca do carrinho. O fechamento de caixa só resume e congela as
 * vendas do período; quem quita o repasse é o acerto feito pela loja.
 */

class PdvError extends Error {}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof PdvError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Dia (AAAA-MM-DD) no fuso da loja. */
function localDay(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
}

// ---------------------------------------------------------------- Catálogo do PDV

export type PdvProduct = {
  displayId: string;
  productId: string;
  name: string;
  barcode: string | null;
  code: string | null;
  imageUrl: string | null;
  /** Preço de venda ao consumidor. Nada de custo, repasse ou ganho aqui. */
  price: number;
  stock: number;
};

/** Expositores instalados do revendedor e o que tem em cada um, para vender. */
export async function getPdvCatalog(tenantId: string, resellerId: string) {
  const displays = await prisma.display.findMany({
    where: { tenantId, resellerId, status: "INSTALLED" },
    select: {
      id: true,
      code: true,
      location: true,
      items: {
        where: { quantity: { gt: 0 } },
        select: {
          productId: true,
          quantity: true,
          unitPrice: true,
          product: {
            select: {
              name: true,
              barcode: true,
              internalCode: true,
              images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 },
            },
          },
        },
        orderBy: { product: { name: "asc" } },
      },
    },
    orderBy: { code: "asc" },
  });
  return {
    displays: displays.map((d) => ({ id: d.id, code: d.code, location: d.location })),
    products: displays.flatMap((d) =>
      d.items.map<PdvProduct>((i) => ({
        displayId: d.id,
        productId: i.productId,
        name: i.product.name,
        barcode: i.product.barcode,
        code: i.product.internalCode,
        imageUrl: i.product.images[0]?.url ?? null,
        price: Number(i.unitPrice),
        stock: i.quantity,
      }))
    ),
  };
}

// ---------------------------------------------------------------- Venda

export type ResellerReceipt = {
  id: string;
  number: number;
  createdAt: Date;
  status: "COMPLETED" | "CANCELED";
  paymentMethod: string;
  total: number;
  displayCode: string;
  resellerName: string;
  items: { name: string; quantity: number; unitPrice: number; total: number }[];
};

async function loadReceipt(
  client: Prisma.TransactionClient | typeof prisma,
  tenantId: string,
  resellerId: string,
  saleId: string
): Promise<ResellerReceipt | null> {
  const sale = await client.resellerSale.findFirst({
    where: { id: saleId, tenantId, resellerId },
    include: {
      items: true,
      display: { select: { code: true } },
      reseller: { select: { name: true } },
    },
  });
  if (!sale) return null;
  return {
    id: sale.id,
    number: sale.number,
    createdAt: sale.createdAt,
    status: sale.status,
    paymentMethod: sale.paymentMethod,
    total: Number(sale.total),
    displayCode: sale.display.code,
    resellerName: sale.reseller.name,
    items: sale.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      total: round2(i.quantity * Number(i.unitPrice)),
    })),
  };
}

export function getResellerReceipt(tenantId: string, resellerId: string, saleId: string) {
  return loadReceipt(prisma, tenantId, resellerId, saleId);
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Registra uma venda do PDV. O mesmo `clientRequestId` enviado de novo (duplo
 * clique, internet que caiu e voltou) devolve a venda já gravada.
 */
export async function createResellerSale(tenantId: string, resellerId: string, input: unknown) {
  const parsed = resellerSaleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { displayId, clientRequestId, paymentMethod } = parsed.data;

  const quantities = new Map<string, number>();
  for (const i of parsed.data.items) quantities.set(i.productId, (quantities.get(i.productId) ?? 0) + i.quantity);

  const existing = async () => {
    const sale = await prisma.resellerSale.findUnique({
      where: { resellerId_clientRequestId: { resellerId, clientRequestId } },
      select: { id: true },
    });
    return sale ? loadReceipt(prisma, tenantId, resellerId, sale.id) : null;
  };

  const already = await existing();
  if (already) return { ok: true, data: already } as const;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await run(() =>
        prisma.$transaction(async (tx) => {
          const display = await tx.display.findFirst({
            where: { id: displayId, tenantId, resellerId, status: "INSTALLED" },
            select: { id: true },
          });
          if (!display) throw new PdvError("Expositor não encontrado.");

          const items = await tx.displayItem.findMany({
            where: { displayId: display.id, productId: { in: [...quantities.keys()] } },
            include: { product: { select: { name: true, costPrice: true } } },
          });
          const byProduct = new Map(items.map((i) => [i.productId, i]));
          for (const productId of quantities.keys()) {
            if (!byProduct.has(productId)) throw new PdvError("Um dos produtos não está neste expositor.");
          }
          const transfers = await resolveItemTransfers(tx, tenantId, resellerId, items);

          // Baixa condicional: duas vendas ao mesmo tempo nunca deixam o saldo negativo.
          for (const [productId, quantity] of quantities) {
            const item = byProduct.get(productId)!;
            const updated = await tx.displayItem.updateMany({
              where: { id: item.id, quantity: { gte: quantity } },
              data: { quantity: { decrement: quantity } },
            });
            if (updated.count === 0) {
              throw new PdvError(`Estoque insuficiente de ${item.product.name}: tem ${item.quantity} no expositor.`);
            }
          }

          const lines = [...quantities].map(([productId, quantity]) => {
            const item = byProduct.get(productId)!;
            return {
              productId,
              name: item.product.name,
              quantity,
              unitPrice: Number(item.unitPrice),
              transferPrice: transfers.get(productId) ?? Number(item.unitPrice),
              costPrice: Number(item.product.costPrice),
            };
          });
          const summary = summarizeLines(lines);
          const last = await tx.resellerSale.findFirst({
            where: { resellerId },
            orderBy: { number: "desc" },
            select: { number: true },
          });

          const sale = await tx.resellerSale.create({
            data: {
              tenantId,
              resellerId,
              displayId: display.id,
              number: (last?.number ?? 0) + 1,
              clientRequestId,
              paymentMethod,
              total: summary.total,
              transferTotal: summary.transfer,
              itemsCount: summary.units,
              items: { create: lines },
            },
          });
          // Movimento do expositor no momento da venda (não só no acerto) — o
          // acerto depois só liga estes movimentos a ele.
          await tx.displayMovement.createMany({
            data: lines.map((line) => ({
              tenantId,
              displayId: display.id,
              productId: line.productId,
              type: "SOLD" as const,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              transferPrice: line.transferPrice,
              commissionAmount: round2(line.quantity * (line.unitPrice - line.transferPrice)),
              costPrice: line.costPrice,
              resellerSaleId: sale.id,
            })),
          });
          return (await loadReceipt(tx, tenantId, resellerId, sale.id))!;
        })
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Mesmo pedido já gravado por outro envio, ou número disputado: confere e tenta de novo.
      const saved = await existing();
      if (saved) return { ok: true, data: saved } as const;
    }
  }
  return { ok: false, error: "Não foi possível registrar a venda agora. Tente de novo." } as const;
}

/**
 * Cancela uma venda do mesmo dia que ainda não entrou em fechamento nem em
 * acerto. A mercadoria volta para o saldo do expositor.
 */
export async function cancelResellerSale(tenantId: string, resellerId: string, saleId: string, reason: string) {
  return run(() =>
    prisma.$transaction(async (tx) => {
      const sale = await tx.resellerSale.findFirst({
        where: { id: saleId, tenantId, resellerId },
        include: { items: true },
      });
      if (!sale) throw new PdvError("Venda não encontrada.");
      if (sale.status === "CANCELED") throw new PdvError("Esta venda já foi cancelada.");
      if (sale.settlementId) throw new PdvError("Esta venda já entrou num acerto com a loja.");
      if (sale.closingId) throw new PdvError("Esta venda já entrou num fechamento de caixa.");
      if (localDay(sale.createdAt) !== localDay(new Date())) {
        throw new PdvError("Só dá para cancelar vendas de hoje.");
      }

      const updated = await tx.resellerSale.updateMany({
        where: { id: sale.id, status: "COMPLETED", settlementId: null, closingId: null },
        data: { status: "CANCELED", canceledAt: new Date(), cancelReason: reason.trim() || null },
      });
      if (updated.count === 0) throw new PdvError("Esta venda mudou agora há pouco. Atualize a tela.");

      for (const item of sale.items) {
        await tx.displayItem.update({
          where: { displayId_productId: { displayId: sale.displayId, productId: item.productId } },
          data: { quantity: { increment: item.quantity } },
        });
      }
      // O movimento SOLD da venda fica no histórico; o cancelamento entra como movimento próprio.
      await tx.displayMovement.createMany({
        data: sale.items.map((item) => ({
          tenantId,
          displayId: sale.displayId,
          productId: item.productId,
          type: "SALE_CANCEL" as const,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          transferPrice: item.transferPrice,
          costPrice: item.costPrice,
          resellerSaleId: sale.id,
        })),
      });
      return { number: sale.number };
    })
  );
}

const EDIT_PAYMENT_LABELS: Record<string, string> = {
  CASH: "Dinheiro",
  PIX: "Pix",
  DEBIT: "Débito",
  CREDIT: "Crédito",
};

export type EditResellerSaleInput = {
  paymentMethod: "CASH" | "PIX" | "DEBIT" | "CREDIT";
  prices: { itemId: string; unitPrice: number }[];
};

/**
 * Corrige uma venda do PDV do representante enquanto o caixa está aberto
 * (sem fechamento e sem acerto) — mesmo espírito da edição de venda do PDV
 * da loja: troca a forma de pagamento e/ou o preço de cada item, nunca o
 * produto nem a quantidade (para isso, cancelar e vender de novo).
 *
 * O repasse à loja de cada item não muda: desconto sai do ganho do
 * representante, e o preço não pode ficar abaixo do repasse.
 * Devolve o que mudou, para a auditoria.
 */
export async function editResellerSale(
  tenantId: string,
  resellerId: string,
  saleId: string,
  input: EditResellerSaleInput
) {
  return run(() =>
    prisma.$transaction(async (tx) => {
      const sale = await tx.resellerSale.findFirst({
        where: { id: saleId, tenantId, resellerId },
        include: { items: true },
      });
      if (!sale) throw new PdvError("Venda não encontrada.");
      if (sale.status === "CANCELED") throw new PdvError("Venda cancelada não pode ser editada.");
      if (sale.settlementId) throw new PdvError("Esta venda já entrou num acerto com a loja.");
      if (sale.closingId) throw new PdvError("O caixa desta venda já foi fechado — não dá para editar.");
      if (!(input.paymentMethod in EDIT_PAYMENT_LABELS)) throw new PdvError("Forma de pagamento inválida.");

      const itemById = new Map(sale.items.map((i) => [i.id, i]));
      const priceChanges: { itemId: string; name: string; before: number; after: number }[] = [];
      for (const edit of input.prices) {
        const item = itemById.get(edit.itemId);
        if (!item) throw new PdvError("Item não encontrado nesta venda.");
        const after = round2(edit.unitPrice);
        const before = Number(item.unitPrice);
        if (!Number.isFinite(after) || after < 0) throw new PdvError(`Preço inválido em ${item.name}.`);
        const transfer = Number(item.transferPrice);
        if (after < transfer) {
          throw new PdvError(
            `O preço de ${item.name} não pode ficar abaixo do repasse à loja (R$ ${transfer.toFixed(2).replace(".", ",")}).`
          );
        }
        if (after !== before) priceChanges.push({ itemId: item.id, name: item.name, before, after });
      }

      const paymentChanged = input.paymentMethod !== sale.paymentMethod;
      if (!paymentChanged && priceChanges.length === 0) throw new PdvError("Nenhuma alteração informada.");

      for (const change of priceChanges) {
        const item = itemById.get(change.itemId)!;
        await tx.resellerSaleItem.update({ where: { id: change.itemId }, data: { unitPrice: change.after } });
        // Mantém o movimento SOLD da venda com o preço corrigido.
        await tx.displayMovement.updateMany({
          where: { resellerSaleId: sale.id, productId: item.productId, type: "SOLD" },
          data: {
            unitPrice: change.after,
            commissionAmount: round2(item.quantity * (change.after - Number(item.transferPrice))),
          },
        });
      }
      const newPrices = new Map(priceChanges.map((c) => [c.itemId, c.after]));
      const summary = summarizeLines(
        sale.items.map((i) => ({
          quantity: i.quantity,
          unitPrice: newPrices.get(i.id) ?? Number(i.unitPrice),
          transferPrice: Number(i.transferPrice),
        }))
      );

      // Condicional: se o caixa fechou ou a venda foi cancelada no meio, não grava.
      const updated = await tx.resellerSale.updateMany({
        where: { id: sale.id, status: "COMPLETED", settlementId: null, closingId: null },
        data: { paymentMethod: input.paymentMethod, total: summary.total },
      });
      if (updated.count === 0) throw new PdvError("Esta venda mudou agora há pouco. Atualize a tela.");

      return {
        number: sale.number,
        payment: paymentChanged
          ? { before: EDIT_PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod, after: EDIT_PAYMENT_LABELS[input.paymentMethod] }
          : null,
        prices: priceChanges.map(({ name, before, after }) => ({ name, before, after })),
        totalBefore: Number(sale.total),
        totalAfter: summary.total,
      };
    })
  );
}

// ---------------------------------------------------------------- Administrativo

/** Números do administrativo: estoque, potenciais, ganhos e o que falta repassar. */
export async function getResellerAdminOverview(tenantId: string, resellerId: string) {
  // Dia 1 do mês no fuso da loja — nunca no relógio do servidor (UTC na Vercel).
  const monthStart = monthRange(currentMonthStartISO()).start;

  const [displays, realized, monthRealized, unsettled, unpaidSettlements, settlements, requests] =
    await Promise.all([
      prisma.display.findMany({
        where: { tenantId, resellerId, status: { not: "RETIRED" } },
        include: {
          items: {
            where: { quantity: { gt: 0 } },
            include: {
              product: { select: { name: true, images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 } } },
            },
            orderBy: { product: { name: "asc" } },
          },
        },
        orderBy: { code: "asc" },
      }),
      prisma.resellerSale.aggregate({
        where: { tenantId, resellerId, status: "COMPLETED" },
        _sum: { total: true, transferTotal: true },
      }),
      prisma.resellerSale.aggregate({
        where: { tenantId, resellerId, status: "COMPLETED", createdAt: { gte: monthStart } },
        _sum: { total: true, transferTotal: true, itemsCount: true },
      }),
      prisma.resellerSale.aggregate({
        where: { tenantId, resellerId, status: "COMPLETED", settlementId: null },
        _sum: { transferTotal: true },
        _count: true,
      }),
      prisma.displaySettlement.aggregate({
        where: { tenantId, resellerId, paidAt: null },
        _sum: { netAmount: true },
      }),
      prisma.displaySettlement.findMany({
        where: { tenantId, resellerId },
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { display: { select: { code: true } } },
      }),
      prisma.restockRequest.findMany({
        where: { tenantId, resellerId },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { items: { include: { product: { select: { name: true } } } } },
      }),
    ]);

  const allItems = displays.flatMap((d) => d.items);
  const transfers = await resolveItemTransfers(prisma, tenantId, resellerId, allItems);

  const displayRows = displays.map((d) => {
    const items = d.items.map((i) => {
      const unitPrice = Number(i.unitPrice);
      const transferPrice = transfers.get(i.productId) ?? unitPrice;
      return {
        productId: i.productId,
        name: i.product.name,
        imageUrl: i.product.images[0]?.url ?? null,
        quantity: i.quantity,
        unitPrice,
        transferPrice,
        gain: unitGain(unitPrice, transferPrice),
        margin: gainMargin(unitPrice, transferPrice),
      };
    });
    const summary = summarizeLines(items);
    return { id: d.id, code: d.code, location: d.location, items, ...summary };
  });

  const stock = summarizeLines(displayRows.flatMap((d) => d.items));
  const realizedTotal = Number(realized._sum.total ?? 0);
  const realizedTransfer = Number(realized._sum.transferTotal ?? 0);
  const monthTotal = Number(monthRealized._sum.total ?? 0);
  const monthTransfer = Number(monthRealized._sum.transferTotal ?? 0);

  return {
    displays: displayRows,
    stock: { units: stock.units, potentialRevenue: stock.total, potentialGain: stock.gain },
    realized: {
      gain: round2(realizedTotal - realizedTransfer),
      monthTotal: round2(monthTotal),
      monthGain: round2(monthTotal - monthTransfer),
      monthItems: monthRealized._sum.itemsCount ?? 0,
    },
    pending: {
      /** Vendas do PDV que ainda vão entrar no próximo acerto. */
      unsettledTransfer: Number(unsettled._sum.transferTotal ?? 0),
      unsettledSales: unsettled._count,
      /** Acertos feitos pela loja e ainda não pagos. */
      settledUnpaid: Number(unpaidSettlements._sum.netAmount ?? 0),
      total: round2(Number(unsettled._sum.transferTotal ?? 0) + Number(unpaidSettlements._sum.netAmount ?? 0)),
    },
    settlements: settlements.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      displayCode: s.display.code,
      itemsSold: s.itemsSold,
      unregisteredItems: s.unregisteredItems,
      grossAmount: Number(s.grossAmount),
      gain: Number(s.commissionAmount),
      netAmount: Number(s.netAmount),
      paidAt: s.paidAt,
      paymentMethod: s.paymentMethod,
    })),
    requests: requests.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      status: r.status,
      notes: r.notes,
      items: r.items.map((i) => ({ name: i.product.name, quantity: i.quantity })),
    })),
  };
}

/** Histórico de vendas do PDV (mais recentes primeiro). */
export async function listResellerSales(tenantId: string, resellerId: string, take = 100) {
  const sales = await prisma.resellerSale.findMany({
    where: { tenantId, resellerId },
    orderBy: { createdAt: "desc" },
    take,
    include: { items: true, display: { select: { code: true } } },
  });
  const today = localDay(new Date());
  return sales.map((s) => {
    const total = Number(s.total);
    const transfer = Number(s.transferTotal);
    return {
      id: s.id,
      number: s.number,
      createdAt: s.createdAt,
      status: s.status,
      paymentMethod: s.paymentMethod,
      displayCode: s.display.code,
      itemsCount: s.itemsCount,
      total,
      transfer,
      gain: round2(total - transfer),
      settled: !!s.settlementId,
      closed: !!s.closingId,
      cancelReason: s.cancelReason,
      canCancel:
        s.status === "COMPLETED" && !s.settlementId && !s.closingId && localDay(s.createdAt) === today,
      items: s.items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
      /** Caixa aberto: dá para corrigir pagamento e preços (ver `editResellerSale`). */
      canEdit: s.status === "COMPLETED" && !s.settlementId && !s.closingId,
      lines: s.items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        transferPrice: Number(i.transferPrice),
      })),
    };
  });
}

// ---------------------------------------------------------------- Fechamento de caixa

const PAYMENT_KEYS = { CASH: "cashTotal", PIX: "pixTotal", DEBIT: "debitTotal", CREDIT: "creditTotal" } as const;

function summarizeClosing(sales: { total: unknown; transferTotal: unknown; itemsCount: number; paymentMethod: string }[]) {
  const byMethod = { cashTotal: 0, pixTotal: 0, debitTotal: 0, creditTotal: 0 };
  let total = 0;
  let transfer = 0;
  let items = 0;
  for (const s of sales) {
    total += Number(s.total);
    transfer += Number(s.transferTotal);
    items += s.itemsCount;
    const key = PAYMENT_KEYS[s.paymentMethod as keyof typeof PAYMENT_KEYS];
    if (key) byMethod[key] += Number(s.total);
  }
  return {
    salesCount: sales.length,
    itemsSold: items,
    total: round2(total),
    transferTotal: round2(transfer),
    gainTotal: round2(total - transfer),
    cashTotal: round2(byMethod.cashTotal),
    pixTotal: round2(byMethod.pixTotal),
    debitTotal: round2(byMethod.debitTotal),
    creditTotal: round2(byMethod.creditTotal),
  };
}

/** Prévia do fechamento: vendas concluídas desde o último fechamento. */
export async function previewCashClosing(tenantId: string, resellerId: string) {
  const [sales, last] = await Promise.all([
    prisma.resellerSale.findMany({
      where: { tenantId, resellerId, status: "COMPLETED", closingId: null },
      select: { total: true, transferTotal: true, itemsCount: true, paymentMethod: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.resellerCashClosing.findFirst({
      where: { tenantId, resellerId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);
  return {
    periodStart: last?.createdAt ?? sales[0]?.createdAt ?? null,
    ...summarizeClosing(sales),
  };
}

/**
 * Fecha o caixa: grava o resumo e marca as vendas como fechadas. NÃO quita o
 * repasse — ele continua pendente até a loja fazer e receber o acerto.
 */
export async function createCashClosing(tenantId: string, resellerId: string) {
  return run(() =>
    prisma.$transaction(async (tx) => {
      const sales = await tx.resellerSale.findMany({
        where: { tenantId, resellerId, status: "COMPLETED", closingId: null },
        select: { id: true, total: true, transferTotal: true, itemsCount: true, paymentMethod: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      });
      if (sales.length === 0) throw new PdvError("Nenhuma venda desde o último fechamento.");
      const last = await tx.resellerCashClosing.findFirst({
        where: { tenantId, resellerId },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      const closing = await tx.resellerCashClosing.create({
        data: {
          tenantId,
          resellerId,
          periodStart: last?.createdAt ?? sales[0].createdAt,
          ...summarizeClosing(sales),
        },
      });
      const linked = await tx.resellerSale.updateMany({
        where: { id: { in: sales.map((s) => s.id) }, closingId: null, status: "COMPLETED" },
        data: { closingId: closing.id },
      });
      if (linked.count !== sales.length) throw new PdvError("Entrou uma venda agora. Confira e feche de novo.");
      return { id: closing.id };
    })
  );
}

export async function listCashClosings(tenantId: string, resellerId: string, take = 30) {
  const closings = await prisma.resellerCashClosing.findMany({
    where: { tenantId, resellerId },
    orderBy: { createdAt: "desc" },
    take,
  });
  return closings.map((c) => ({
    id: c.id,
    periodStart: c.periodStart,
    createdAt: c.createdAt,
    salesCount: c.salesCount,
    itemsSold: c.itemsSold,
    total: Number(c.total),
    transferTotal: Number(c.transferTotal),
    gainTotal: Number(c.gainTotal),
    cashTotal: Number(c.cashTotal),
    pixTotal: Number(c.pixTotal),
    debitTotal: Number(c.debitTotal),
    creditTotal: Number(c.creditTotal),
  }));
}
