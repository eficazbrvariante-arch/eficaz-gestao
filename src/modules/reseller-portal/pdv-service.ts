import { longTransaction } from "@/lib/long-transaction";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { resellerSaleSchema } from "@/lib/validations/display";
import { listItemTransfers, resolveItemTransfers } from "@/modules/displays/display-service";
import { computePartnerBalance } from "@/modules/finance/partner-balance";
import {
  applyDiscounts,
  gainMargin,
  round2,
  summarizeLines,
  unitGain,
  type DiscountInput,
} from "@/modules/displays/transfer";
import { currentMonthStartISO, formatBRL, monthRange } from "@/lib/format";
import { verifyResellerPin } from "./portal-service";
import { portalDisplayLabel } from "./display-label";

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

/** Venda abaixo do repasse (inclui brinde) sem PIN válido — a tela pede o PIN e mostra o prejuízo. */
class PinRequiredError extends Error {
  constructor(readonly loss: number) {
    super("PIN necessário");
  }
}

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
    displays: displays.map((d, i) => ({ id: d.id, label: portalDisplayLabel(i, displays.length), location: d.location })),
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
  /** Soma dos preços de tabela e desconto concedido (0 em vendas sem desconto). */
  subtotal: number;
  discountTotal: number;
  resellerName: string;
  /** Primeiro nome do cliente ligado à venda (o comprovante não leva telefone). */
  customerFirstName: string | null;
  items: { name: string; quantity: number; unitPrice: number; listPrice: number; discount: number; total: number }[];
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
      reseller: { select: { name: true } },
      customer: { select: { name: true } },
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
    subtotal: Number(sale.subtotal ?? sale.total),
    discountTotal: Number(sale.discountTotal),
    resellerName: sale.reseller.name,
    customerFirstName: sale.customer?.name.trim().split(" ")[0] ?? null,
    items: sale.items.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      listPrice: Number(i.listPrice ?? i.unitPrice),
      discount: Number(i.discount),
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
  const discounts = new Map<string, DiscountInput>();
  for (const i of parsed.data.items) {
    quantities.set(i.productId, (quantities.get(i.productId) ?? 0) + i.quantity);
    if (i.discount && i.discount.value > 0) discounts.set(i.productId, i.discount);
  }
  const saleDiscount = parsed.data.saleDiscount && parsed.data.saleDiscount.value > 0 ? parsed.data.saleDiscount : null;

  // PIN só é conferido se veio (erro conta para o bloqueio de 5 tentativas).
  // Se a venda ficar abaixo do repasse sem PIN válido, a transação recusa.
  let pinOk = false;
  if (parsed.data.pin) {
    const check = await verifyResellerPin(resellerId, parsed.data.pin);
    if (!check.ok) return { ok: false, error: check.error, pinRequired: true } as const;
    pinOk = true;
  }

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
        longTransaction(async (tx) => {
          const display = await tx.display.findFirst({
            where: { id: displayId, tenantId, resellerId, status: "INSTALLED" },
            select: { id: true, channel: true },
          });
          if (!display) throw new PdvError("Expositor não encontrado.");
          const isBackpack = display.channel === "MOBILE";

          // Cliente opcional — só os do próprio representante.
          const customerId = parsed.data.customerId || null;
          if (customerId) {
            const customer = await tx.resellerCustomer.findFirst({
              where: { id: customerId, tenantId, resellerId },
              select: { id: true },
            });
            if (!customer) throw new PdvError("Cliente não encontrado. Busque pelo telefone de novo.");
          }

          const items = await tx.displayItem.findMany({
            where: { displayId: display.id, productId: { in: [...quantities.keys()] } },
            include: { product: { select: { name: true, costPrice: true } } },
          });
          const byProduct = new Map(items.map((i) => [i.productId, i]));
          for (const productId of quantities.keys()) {
            if (!byProduct.has(productId)) {
              throw new PdvError(isBackpack ? "Um dos produtos não está mais na mochila." : "Um dos produtos não está neste expositor.");
            }
          }
          const transfers = await resolveItemTransfers(tx, tenantId, resellerId, items);

          // Preço e repasse do servidor; desconto sai do ganho, nunca do repasse.
          const priced = applyDiscounts(
            [...quantities].map(([productId, quantity]) => {
              const item = byProduct.get(productId)!;
              return {
                productId,
                quantity,
                listPrice: Number(item.unitPrice),
                transferPrice: transfers.get(productId) ?? Number(item.unitPrice),
                discount: discounts.get(productId) ?? null,
              };
            }),
            saleDiscount
          );
          if (priced.belowTransfer && !pinOk) throw new PinRequiredError(priced.loss);

          // Baixa condicional: duas vendas ao mesmo tempo nunca deixam o saldo negativo.
          for (const [productId, quantity] of quantities) {
            const item = byProduct.get(productId)!;
            const updated = await tx.displayItem.updateMany({
              where: { id: item.id, quantity: { gte: quantity } },
              data: { quantity: { decrement: quantity } },
            });
            if (updated.count === 0) {
              throw new PdvError(`Estoque insuficiente de ${item.product.name}: tem ${item.quantity} ${isBackpack ? "na mochila" : "no expositor"}.`);
            }
          }

          const lines = priced.lines.map((p) => {
            const item = byProduct.get(p.productId)!;
            return {
              productId: p.productId,
              name: item.product.name,
              quantity: p.quantity,
              unitPrice: p.unitPrice,
              transferPrice: p.transferPrice,
              costPrice: Number(item.product.costPrice),
              listPrice: p.listPrice,
              discount: p.discountAmount,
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
              subtotal: priced.subtotal,
              discountTotal: priced.discountTotal,
              belowTransfer: priced.belowTransfer,
              pinAuthorized: priced.belowTransfer && pinOk,
              customerId,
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
      if (error instanceof PinRequiredError) {
        return {
          ok: false,
          error: `Esta venda fica abaixo do repasse: você assume um prejuízo de ${formatBRL(error.loss)}. Confirme com o PIN do administrativo.`,
          pinRequired: true,
          loss: error.loss,
        } as const;
      }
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
    longTransaction(async (tx) => {
      const sale = await tx.resellerSale.findFirst({
        where: { id: saleId, tenantId, resellerId },
        include: { items: true },
      });
      if (!sale) throw new PdvError("Venda não encontrada.");
      if (sale.status === "CANCELED") throw new PdvError("Esta venda já foi cancelada.");
      if (sale.settlementId) throw new PdvError("Esta venda já entrou num acerto com a loja.");
      if (sale.closingId) throw new PdvError("Esta venda já entrou num fechamento de caixa.");
      // A loja já achou este pagamento na maquininha: cancelar deixaria dinheiro sem venda.
      if (sale.machineCheckedAt) throw new PdvError("A loja já conferiu esta venda. Fale com a loja para cancelar.");
      if (localDay(sale.createdAt) !== localDay(new Date())) {
        throw new PdvError("Só dá para cancelar vendas de hoje.");
      }

      const updated = await tx.resellerSale.updateMany({
        where: { id: sale.id, status: "COMPLETED", settlementId: null, closingId: null, machineCheckedAt: null },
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
  /** PIN do administrativo — obrigatório só se algum preço ficar abaixo do repasse. */
  pin?: string;
};

/**
 * Corrige uma venda do PDV do representante enquanto o caixa está aberto
 * (sem fechamento e sem acerto) — mesmo espírito da edição de venda do PDV
 * da loja: troca a forma de pagamento e/ou o preço de cada item, nunca o
 * produto nem a quantidade (para isso, cancelar e vender de novo).
 *
 * O repasse à loja de cada item não muda: desconto sai do ganho do
 * representante. Preço abaixo do repasse (inclusive brinde R$ 0,00) só com
 * o PIN do administrativo, e a resposta informa o prejuízo.
 * Devolve o que mudou, para a auditoria.
 */
export async function editResellerSale(
  tenantId: string,
  resellerId: string,
  saleId: string,
  input: EditResellerSaleInput
): Promise<
  | { ok: true; data: Awaited<ReturnType<typeof editResellerSaleTx>> }
  | { ok: false; error: string; pinRequired?: boolean; loss?: number }
> {
  let pinOk = false;
  if (input.pin) {
    const check = await verifyResellerPin(resellerId, input.pin);
    if (!check.ok) return { ok: false, error: check.error, pinRequired: true };
    pinOk = true;
  }
  try {
    return await run(() => editResellerSaleTx(tenantId, resellerId, saleId, input, pinOk));
  } catch (error) {
    if (error instanceof PinRequiredError) {
      return {
        ok: false,
        error: `Com este preço a venda fica abaixo do repasse: você assume um prejuízo de ${formatBRL(error.loss)}. Confirme com o PIN do administrativo.`,
        pinRequired: true,
        loss: error.loss,
      };
    }
    throw error;
  }
}

function editResellerSaleTx(
  tenantId: string,
  resellerId: string,
  saleId: string,
  input: EditResellerSaleInput,
  pinOk: boolean
) {
  return longTransaction(async (tx) => {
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
      if (after !== before) priceChanges.push({ itemId: item.id, name: item.name, before, after });
    }

    const paymentChanged = input.paymentMethod !== sale.paymentMethod;
    if (!paymentChanged && priceChanges.length === 0) throw new PdvError("Nenhuma alteração informada.");

    const newPrices = new Map(priceChanges.map((c) => [c.itemId, c.after]));
    const finalLines = sale.items.map((i) => {
      const unitPrice = newPrices.get(i.id) ?? Number(i.unitPrice);
      // Venda antiga (antes dos descontos) não tem preço de tabela: vale o preço original.
      const listPrice = i.listPrice != null ? Number(i.listPrice) : Number(i.unitPrice);
      return { item: i, quantity: i.quantity, unitPrice, listPrice, transferPrice: Number(i.transferPrice) };
    });
    const below = finalLines.filter((l) => l.unitPrice < l.transferPrice);
    const loss = round2(below.reduce((acc, l) => acc + l.quantity * (l.transferPrice - l.unitPrice), 0));
    // Só pede PIN se a edição muda preço e o resultado fica abaixo do repasse.
    if (below.length > 0 && priceChanges.length > 0 && !pinOk) throw new PinRequiredError(loss);

    for (const change of priceChanges) {
      const item = itemById.get(change.itemId)!;
      const listPrice = item.listPrice != null ? Number(item.listPrice) : Number(item.unitPrice);
      await tx.resellerSaleItem.update({
        where: { id: change.itemId },
        data: {
          unitPrice: change.after,
          listPrice,
          discount: round2(Math.max(0, item.quantity * (listPrice - change.after))),
        },
      });
      // Mantém o movimento SOLD da venda com o preço corrigido.
      await tx.displayMovement.updateMany({
        where: { resellerSaleId: sale.id, productId: item.productId, type: "SOLD" },
        data: {
          unitPrice: change.after,
          commissionAmount: round2(item.quantity * (change.after - Number(item.transferPrice))),
        },
      });
    }
    const summary = summarizeLines(finalLines);
    const subtotal = round2(finalLines.reduce((acc, l) => acc + l.quantity * l.listPrice, 0));

    // Condicional: se o caixa fechou ou a venda foi cancelada no meio, não grava.
    const updated = await tx.resellerSale.updateMany({
      where: { id: sale.id, status: "COMPLETED", settlementId: null, closingId: null },
      data: {
        paymentMethod: input.paymentMethod,
        total: summary.total,
        subtotal,
        discountTotal: round2(Math.max(0, subtotal - summary.total)),
        belowTransfer: below.length > 0,
        pinAuthorized: below.length > 0 ? sale.pinAuthorized || pinOk : false,
      },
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
      belowTransfer: below.length > 0,
      loss,
    };
  });
}

// ---------------------------------------------------------------- Administrativo

/** Números do administrativo: estoque, potenciais, ganhos e o que falta repassar. */
export async function getResellerAdminOverview(tenantId: string, resellerId: string) {
  // Dia 1 do mês no fuso da loja — nunca no relógio do servidor (UTC na Vercel).
  const monthStart = monthRange(currentMonthStartISO()).start;

  const [displays, realized, monthRealized, unsettled, unpaidSettlements, settlements, requests, credits] =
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
      prisma.resellerSale.groupBy({
        by: ["paymentMethod"],
        where: { tenantId, resellerId, status: "COMPLETED", settlementId: null },
        _sum: { total: true, transferTotal: true },
        _count: true,
      }),
      prisma.displaySettlement.aggregate({
        where: { tenantId, resellerId, paidAt: null },
        _sum: { netAmount: true, paidAmount: true },
      }),
      prisma.displaySettlement.findMany({
        where: { tenantId, resellerId },
        orderBy: { createdAt: "desc" },
        take: 30,
        // Código do expositor é controle interno da loja — não vai ao portal.
      }),
      prisma.restockRequest.findMany({
        where: { tenantId, resellerId },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { items: { include: { product: { select: { name: true } } } } },
      }),
      // Acertos pagos a mais: comissão que a Eficaz BR ainda deve a ele.
      prisma.displaySettlement.findMany({
        where: { tenantId, resellerId, paidAmount: { gt: prisma.displaySettlement.fields.netAmount } },
        select: { netAmount: true, paidAmount: true },
      }),
    ]);

  const allItems = displays.flatMap((d) => d.items);
  const transfers = new Map((await listItemTransfers(prisma, tenantId, resellerId, allItems)).map((value, index) => [allItems[index].id, value]));

  const displayRows = displays.map((d) => {
    const items = d.items.map((i) => {
      const unitPrice = Number(i.unitPrice);
      const transferPrice = transfers.get(i.id) ?? unitPrice;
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
    return { id: d.id, label: portalDisplayLabel(displays.indexOf(d), displays.length), location: d.location, items, ...summary };
  });

  const stock = summarizeLines(displayRows.flatMap((d) => d.items));
  // Acertos pendentes menos as parcelas já pagas.
  const credit = round2(credits.reduce((acc, s) => acc + Number(s.paidAmount) - Number(s.netAmount), 0));
  const settledUnpaid = round2(Number(unpaidSettlements._sum.netAmount ?? 0) - Number(unpaidSettlements._sum.paidAmount ?? 0));
  // Mesma conta da ficha do expositor na loja. Negativo = a Eficaz BR é quem deve a ele.
  const account = computePartnerBalance(
    "DISPLAY",
    unsettled.map((row) => ({
      paymentMethod: row.paymentMethod, total: Number(row._sum.total ?? 0), transferTotal: Number(row._sum.transferTotal ?? 0),
    })),
    { previous: round2(settledUnpaid - credit) }
  );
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
    /** Conta aberta: vendas ainda sem acerto mais o que ficou dos acertos anteriores. */
    account,
    pending: {
      /** Vendas do PDV que ainda vão entrar no próximo acerto. */
      unsettledTransfer: account.storeShare,
      unsettledSales: unsettled.reduce((acc, row) => acc + row._count, 0),
      /** Acertos feitos pela loja e ainda não pagos. */
      settledUnpaid,
      /** Cartão dessas vendas, que já caiu na máquina da loja. */
      card: account.receivedByStore,
      /** O que ele já entregou além da parte da loja em acertos anteriores. */
      paidAhead: credit,
      total: account.toTransfer,
      /** Comissão que a Eficaz BR ainda deve a ele. */
      credit: account.toPay,
    },
    settlements: settlements.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      itemsSold: s.itemsSold,
      unregisteredItems: s.unregisteredItems,
      /** Perdas cobradas (extravio, furto, dano), já somadas no repasse. */
      lossesCharged: Number(s.lossesCharged),
      returnedItems: s.returnedItems,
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
    include: { items: true },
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
      itemsCount: s.itemsCount,
      total,
      transfer,
      gain: round2(total - transfer),
      subtotal: s.subtotal != null ? Number(s.subtotal) : total,
      discountTotal: Number(s.discountTotal),
      belowTransfer: s.belowTransfer,
      pinAuthorized: s.pinAuthorized,
      machineMissing: s.machineMissing,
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
    longTransaction(async (tx) => {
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
