import { isHeldByPartner } from "@/modules/finance/partner-balance";
import { getMachineRates } from "@/modules/finance/machine-rates";
import { ALREADY_DONE, claimOperation } from "@/modules/finance/operation-key";
import { longTransaction } from "@/lib/long-transaction";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, formatBRL, monthRange, periodRange } from "@/lib/format";
import type { PaymentMethod, ResellerStatus } from "@/generated/prisma/enums";
import type { DisplaySettlement, Prisma } from "@/generated/prisma/client";
import {
  displayItemPriceSchema,
  displayLoadSchema,
  displayReturnSchema,
  displaySettlementSchema,
  type DisplaySettlementData,
  type DisplaySettlementInput,
} from "@/lib/validations/display";
import { recordDisplayCashPayout, recordDisplayCashReceipt } from "./display-cash-service";
import { resolveTransferPrice, round2, summarizeLines } from "./transfer";
import { computeDisplayBalance, computeFinancialPosition, dueDateFor, restockBlockReason, settlementCredit, settlementOutstanding } from "./financial";
import { RESTOCK_WINDOW_DAYS, restockStatusFor, suggestRestock } from "./restock";
import { computeIndicators } from "./indicators";
import { pinColor } from "./network-map";
import { salesPeriodsStart, summarizeSales, summarizeSalesPeriods } from "./sales-periods";
import {
  allocateMissing,
  isLoss,
  occurrenceCharge,
  OCCURRENCE_LABELS,
  summarizeOccurrences,
  type OccurrenceType,
} from "./occurrences";
import { CARD_PAYMENT_NOTE, CREDIT_PAYMENT_NOTE } from "./display-undo";

/**
 * Expositores em consignação.
 *
 * A mercadoria nunca deixa de ser da loja: a carga tira do estoque da loja e
 * passa para o saldo do expositor (`DisplayItem`), o recolhimento devolve, e o
 * acerto junta as vendas feitas no PDV do portal (já baixadas do saldo) com o
 * que faltou na contagem da visita sem venda registrada, e registra o repasse
 * a receber (ver `transfer.ts`: ganho do revendedor = venda − repasse). O que é
 * recebido entra no Caixa dos Expositores (`display-cash-service.ts`), nunca no
 * caixa da loja.
 */

type Actor = { id: string; name: string; tenantId: string };
type Tx = Prisma.TransactionClient;

export type ServiceResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

class DisplayError extends Error {}

/** Próximo código livre no formato `EXP-001`, a partir do maior já usado. */
export async function suggestNextDisplayCode(tenantId: string) {
  const displays = await prisma.display.findMany({ where: { tenantId }, select: { code: true } });
  const max = displays.reduce((acc, d) => {
    const match = /^EXP-(\d+)$/i.exec(d.code);
    return match ? Math.max(acc, Number(match[1])) : acc;
  }, 0);
  return `EXP-${String(max + 1).padStart(3, "0")}`;
}

/** Suspenso, em encerramento ou encerrado: não recebe mercadoria nova. */
export const NO_NEW_GOODS: ResellerStatus[] = ["SUSPENDED", "CLOSING", "INACTIVE"];
export const NO_NEW_GOODS_ERROR = "Este representante está suspenso ou sendo encerrado. Ele não recebe mercadoria nova.";

async function findDisplay(tx: Tx, tenantId: string, displayId: string) {
  const display = await tx.display.findFirst({
    where: { id: displayId, tenantId },
    include: {
      reseller: {
        select: {
          id: true,
          name: true,
          status: true,
          paymentTermDays: true,
          blockRestockWhenOverdue: true,
          blockRestockWhenOverLimit: true,
        },
      },
    },
  });
  if (!display) throw new DisplayError("Expositor não encontrado.");
  if (display.status === "RETIRED") throw new DisplayError("Este expositor está aposentado.");
  return display;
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
export async function loadDisplay(
  actor: Actor,
  displayId: string,
  input: unknown,
  options: { canOverrideBlock?: boolean; requestKey?: string } = {}
) {
  const parsed = displayLoadSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, quantity, unitPrice, transferPrice, saveAsResellerPrice, overrideBlock, restockRequestId } =
    parsed.data;

  return run(() =>
    longTransaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      // Mochila só recebe por envio confirmado (ver `br-mobile/shipment-service.ts`).
      if (display.channel === "MOBILE") throw new DisplayError("Mochila recebe mercadoria pelo BR Mobile.");
      if (display.reseller && NO_NEW_GOODS.includes(display.reseller.status)) throw new DisplayError(NO_NEW_GOODS_ERROR);
      if (!(await claimOperation(tx, actor.tenantId, options.requestKey))) throw new DisplayError(ALREADY_DONE);
      // Bloqueio configurável (inadimplência / limite): só o Admin libera, confirmando.
      let overridden: string | null = null;
      if (display.reseller && (display.reseller.blockRestockWhenOverdue || display.reseller.blockRestockWhenOverLimit)) {
        const position = await getResellerFinancialPosition(actor.tenantId, display.reseller.id, tx);
        const reason = restockBlockReason(position, display.reseller);
        if (reason) {
          if (!overrideBlock || !options.canOverrideBlock) {
            throw new DisplayError(
              `Reposição bloqueada para ${display.reseller.name}: ${reason}. ${
                options.canOverrideBlock ? "Confirme para liberar esta carga mesmo assim." : "Só o Admin pode liberar esta carga."
              }`
            );
          }
          overridden = reason;
        }
      }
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
          transferPrice,
        },
        update: { quantity: { increment: quantity }, unitPrice, transferPrice },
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
            transferPrice,
          },
          update: { price: unitPrice, transferPrice },
        });
      }
      // Carga que atende um pedido de reposição: soma no atendido e o pedido
      // fica Parcial ou Atendido sozinho.
      let fulfilled: { requestId: string; status: "OPEN" | "PARTIAL" | "DONE" } | null = null;
      if (restockRequestId) {
        const request = await tx.restockRequest.findFirst({
          where: {
            id: restockRequestId,
            tenantId: actor.tenantId,
            status: { in: ["OPEN", "PARTIAL"] },
            resellerId: display.reseller?.id ?? "__sem_revendedor__",
            OR: [{ displayId: display.id }, { displayId: null }],
          },
          include: { items: true },
        });
        if (!request) throw new DisplayError("Pedido de reposição não encontrado, já tratado ou de outro ponto.");
        const item = request.items.find((i) => i.productId === product.id);
        if (item) {
          const next = Math.min(item.quantity, item.fulfilledQuantity + quantity);
          await tx.restockRequestItem.update({ where: { id: item.id }, data: { fulfilledQuantity: next } });
          item.fulfilledQuantity = next;
          const status = restockStatusFor(request.items);
          await tx.restockRequest.update({
            where: { id: request.id },
            data: {
              status,
              ...(status === "DONE" ? { handledAt: new Date(), handledById: actor.id } : {}),
            },
          });
          fulfilled = { requestId: request.id, status };
        }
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
          restockRequestId: fulfilled?.requestId ?? null,
        },
      });
      return {
        fulfilled,
        description: `${quantity}x ${product.name} → ${display.code}${
          overridden ? ` (carga liberada pelo Admin apesar do bloqueio: ${overridden})` : ""
        }`,
        overridden,
      };
    })
  );
}

/**
 * Muda o preço de venda e o repasse de um produto que já está no expositor
 * (vale para as próximas vendas — o que já foi vendido no PDV fica com os
 * valores da venda). Opcionalmente grava como os valores combinados com o
 * revendedor, para as próximas cargas.
 */
export async function updateDisplayItemPrice(actor: Actor, displayId: string, input: unknown) {
  const parsed = displayItemPriceSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, unitPrice, transferPrice, saveAsResellerPrice } = parsed.data;

  return run(() =>
    longTransaction(async (tx) => {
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
      await tx.displayItem.update({ where: { id: item.id }, data: { unitPrice, transferPrice } });
      if (saveAsResellerPrice && display.reseller) {
        await tx.resellerProductPrice.upsert({
          where: { resellerId_productId: { resellerId: display.reseller.id, productId } },
          create: {
            tenantId: actor.tenantId,
            resellerId: display.reseller.id,
            productId,
            price: unitPrice,
            transferPrice,
          },
          update: { price: unitPrice, transferPrice },
        });
      }
      return {
        description: `${display.code}: ${item.product.name} — venda ${formatBRL(previous)} → ${formatBRL(unitPrice)}, repasse ${formatBRL(transferPrice)}`,
      };
    })
  );
}

/** Recolhimento: volta do expositor para o estoque da loja. */
export async function returnFromDisplay(actor: Actor, displayId: string, input: unknown, requestKey?: string) {
  const parsed = displayReturnSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }
  const { productId, quantity } = parsed.data;

  return run(() =>
    longTransaction(async (tx) => {
      const display = await findDisplay(tx, actor.tenantId, displayId);
      const item = await tx.displayItem.findUnique({
        where: { displayId_productId: { displayId: display.id, productId } },
        include: { product: { select: { name: true } } },
      });
      if (!(await claimOperation(tx, actor.tenantId, requestKey))) throw new DisplayError(ALREADY_DONE);
      // Condicional: venda e recolhimento juntos nunca deixam o saldo negativo.
      const taken = item
        ? await tx.displayItem.updateMany({
            where: { id: item.id, quantity: { gte: quantity } },
            data: { quantity: { decrement: quantity } },
          })
        : { count: 0 };
      if (!item || taken.count === 0) {
        throw new DisplayError(
          `O expositor só tem ${item?.quantity ?? 0} un. deste produto para recolher.`
        );
      }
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
 * Acerto da visita (conferência). Junta:
 *   - as vendas do PDV do portal ainda não acertadas (já saíram do saldo),
 *     cobradas pelo repasse;
 *   - a falta na contagem, explicada por ocorrência (ver `occurrences.ts`):
 *     venda não registrada (cobrada pelo preço de venda), extravio/furto/dano
 *     (cobrado pelo repasse ou absorvido pela Eficaz BR) e devolução (volta
 *     ao estoque da loja). Falta sem explicação = venda não registrada.
 * Produto não informado na contagem é tratado como "bate com o sistema".
 * `netAmount` = tudo o que o representante paga; `commissionAmount` = o
 * ganho dele nas vendas do PDV (venda não registrada não dá ganho).
 */
export async function settleDisplay(
  actor: Actor,
  displayId: string,
  input: DisplaySettlementInput,
  requestKey?: string
) {
  const parsed = displaySettlementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." } as const;
  }

  return run(() =>
    longTransaction(async (tx) => {
      if (!(await claimOperation(tx, actor.tenantId, requestKey))) throw new DisplayError(ALREADY_DONE);
      return settleInTx(tx, actor, displayId, parsed.data);
    })
  );
}

/** O acerto em si, para rodar também dentro do recebimento (`receiveFromDisplay`). */
async function settleInTx(
  tx: Tx,
  actor: Actor,
  displayId: string,
  data: DisplaySettlementData
) {
  const paymentMethod = data.paymentMethod || null;
  const display = await findDisplay(tx, actor.tenantId, displayId);
  // No BR Mobile o Pix já está com a loja: a regra deste acerto não serve para a mochila.
  if (display.channel === "MOBILE") throw new DisplayError("O acerto do motoboy não é feito em Expositores.");
  const [items, pendingSales] = await Promise.all([
    tx.displayItem.findMany({
      where: { displayId: display.id },
      include: { product: { select: { name: true } } },
    }),
    tx.resellerSale.findMany({
      where: { displayId: display.id, settlementId: null, status: "COMPLETED" },
      include: {
        items: true,
        movements: { where: { type: "SOLD" }, select: { id: true } },
      },
    }),
  ]);
  const countByProduct = new Map(data.counts.map((c) => [c.productId, c.remaining]));
  const informedByProduct = new Map<string, NonNullable<typeof data.occurrences>>();
  for (const o of data.occurrences ?? []) {
    informedByProduct.set(o.productId, [...(informedByProduct.get(o.productId) ?? []), o]);
  }
  for (const productId of informedByProduct.keys()) {
    if (!items.some((i) => i.productId === productId)) {
      throw new DisplayError("Ocorrência de um produto que não está neste expositor.");
    }
  }

  const missingItems: { item: (typeof items)[number]; quantity: number }[] = [];
  for (const item of items) {
    const remaining = countByProduct.get(item.productId) ?? item.quantity;
    if (remaining > item.quantity) {
      throw new DisplayError(
        `${item.product.name}: a contagem (${remaining}) é maior que o saldo do expositor (${item.quantity}). Se levou mais mercadoria, registre uma carga antes.`
      );
    }
    if (remaining < item.quantity) missingItems.push({ item, quantity: item.quantity - remaining });
    else if ((informedByProduct.get(item.productId) ?? []).some((o) => o.quantity > 0)) {
      throw new DisplayError(`${item.product.name}: não faltou nada na contagem para explicar.`);
    }
  }

  const transfers = await resolveItemTransfers(
    tx,
    actor.tenantId,
    display.reseller?.id ?? null,
    missingItems.map((u) => u.item)
  );
  const productCosts = new Map(
    (
      await tx.product.findMany({
        where: { tenantId: actor.tenantId, id: { in: items.map((i) => i.productId) } },
        select: { id: true, costPrice: true },
      })
    ).map((p) => [p.id, Number(p.costPrice)])
  );

  // Cada falta repartida entre as ocorrências (o resto = venda não registrada).
  type Occurrence = {
    item: (typeof items)[number];
    type: OccurrenceType;
    quantity: number;
    unitPrice: number;
    transferPrice: number;
    costPrice: number;
    chargeReseller: boolean;
    reason: string | null;
    responsible: string | null;
    photos: string[];
  };
  const occurrences: Occurrence[] = [];
  for (const { item, quantity } of missingItems) {
    const unitPrice = Number(item.unitPrice);
    const transferPrice = transfers.get(item.productId) ?? unitPrice;
    const costPrice = productCosts.get(item.productId) ?? 0;
    const informed = (informedByProduct.get(item.productId) ?? []).map((o) => ({
      type: o.type,
      quantity: o.quantity,
      chargeReseller: isLoss(o.type) ? o.chargeReseller : false,
      reason: o.reason || null,
      responsible: o.responsible || null,
      photos: o.photos,
    }));
    const allocation = allocateMissing(quantity, informed, (rest) => ({
      type: "UNREGISTERED_SALE" as const,
      quantity: rest,
      chargeReseller: false,
      reason: null,
      responsible: null,
      photos: [],
    }));
    if (!allocation.ok) {
      throw new DisplayError(
        `${item.product.name}: faltaram ${quantity} un., mas as ocorrências somam ${allocation.explained}.`
      );
    }
    for (const o of allocation.lines) {
      occurrences.push({ item, unitPrice, transferPrice, costPrice, ...o });
    }
  }
  const occurrenceTotals = summarizeOccurrences(occurrences);

  // Uma linha por produto: vendas do PDV + vendido sem registro (totais do acerto).
  type Line = { quantity: number; total: number; transfer: number };
  const lines = new Map<string, Line>();
  // Só o que ainda não tem movimento: vendido sem registro e vendas do PDV
  // gravadas antes de a venda passar a gerar o próprio movimento SOLD.
  const movementLines = new Map<string, Line>();
  const add = (
    target: Map<string, Line>,
    productId: string,
    quantity: number,
    unitPrice: number,
    transferPrice: number
  ) => {
    const line = target.get(productId) ?? { quantity: 0, total: 0, transfer: 0 };
    line.quantity += quantity;
    line.total += quantity * unitPrice;
    line.transfer += quantity * transferPrice;
    target.set(productId, line);
  };
  const saleMovementIds: string[] = [];
  for (const sale of pendingSales) {
    const hasMovements = sale.movements.length > 0;
    saleMovementIds.push(...sale.movements.map((m) => m.id));
    for (const i of sale.items) {
      add(lines, i.productId, i.quantity, Number(i.unitPrice), Number(i.transferPrice));
      if (!hasMovements) add(movementLines, i.productId, i.quantity, Number(i.unitPrice), Number(i.transferPrice));
    }
  }
  // Venda não registrada: a loja recebe o preço de venda (repasse = preço, ganho zero).
  for (const o of occurrences) {
    if (o.type !== "UNREGISTERED_SALE") continue;
    add(lines, o.item.productId, o.quantity, o.unitPrice, o.unitPrice);
    add(movementLines, o.item.productId, o.quantity, o.unitPrice, o.unitPrice);
  }

  const summary = summarizeLines(
    [...lines.values()].map((l) => ({ quantity: 1, unitPrice: l.total, transferPrice: l.transfer }))
  );
  const grossAmount = summary.total;
  // Perdas cobradas entram no que o representante paga (não são venda).
  const netAmount = round2(summary.transfer + occurrenceTotals.lossesCharged);
  const commissionAmount = summary.gain;
  const itemsSold = [...lines.values()].reduce((acc, l) => acc + l.quantity, 0);
  const unregisteredItems = occurrenceTotals.unregisteredUnits;

  const createdAt = new Date();
  const settlement = await tx.displaySettlement.create({
    data: {
      tenantId: actor.tenantId,
      displayId: display.id,
      resellerId: display.reseller?.id ?? null,
      grossAmount,
      commissionPercent: 0,
      commissionAmount,
      netAmount,
      itemsSold,
      unregisteredItems,
      lossesCharged: occurrenceTotals.lossesCharged,
      lossesAbsorbed: occurrenceTotals.lossesAbsorbed,
      returnedItems: occurrenceTotals.returnedUnits,
      dueDate: dueDateFor(createdAt, display.reseller?.paymentTermDays ?? 7),
      paidAt: netAmount === 0 ? createdAt : null,
      createdAt,
      notes: data.notes || null,
      userId: actor.id,
    },
  });

  // Débito e crédito das vendas passaram na máquina da Eficaz BR: esse dinheiro
  // já está com a loja e abate do que o representante paga (deste acerto primeiro).
  let cardExcess = 0;
  for (const method of ["DEBIT", "CREDIT"] as const) {
    const card = round2(
      pendingSales.filter((sale) => sale.paymentMethod === method).reduce((acc, sale) => acc + Number(sale.total), 0)
    );
    if (card <= 0) continue;
    const { excess } = await payOpenSettlements(tx, actor, display.id, {
      amount: card,
      method,
      notes: CARD_PAYMENT_NOTE,
      first: settlement.id,
    });
    cardExcess = round2(cardExcess + excess);
  }
  if (cardExcess > 0) {
    const note = `Cartão passou do que ele devia: Eficaz BR devolve ${formatBRL(cardExcess)} ao expositor.`;
    await tx.displaySettlement.update({
      where: { id: settlement.id },
      data: { notes: [data.notes, note].filter(Boolean).join(" · ") },
    });
  }

  await applyCredit(tx, actor, display.id, settlement.id);

  const afterCard = await tx.displaySettlement.findUniqueOrThrow({ where: { id: settlement.id } });
  let remaining = afterCard.paidAt ? 0 : round2(netAmount - Number(afterCard.paidAmount));
  if (paymentMethod && remaining > 0) {
    await paySettlement(tx, actor, afterCard, { amount: remaining, method: paymentMethod });
    await recordDisplayCashReceipt(tx, actor, {
      amount: remaining,
      paymentMethod,
      description: `Acerto expositor ${display.code}${display.reseller ? ` — ${display.reseller.name}` : ""}`,
      settlementId: settlement.id,
    });
    remaining = 0;
  }

  if (pendingSales.length > 0) {
    // Condicional em `settlementId: null`: dois acertos ao mesmo tempo não pegam a mesma venda.
    const linked = await tx.resellerSale.updateMany({
      where: { id: { in: pendingSales.map((s) => s.id) }, settlementId: null, status: "COMPLETED" },
      data: { settlementId: settlement.id },
    });
    if (linked.count !== pendingSales.length) {
      throw new DisplayError("As vendas do portal mudaram durante o acerto. Tente de novo.");
    }
  }
  for (const u of missingItems) {
    // Condicional no saldo contado: uma venda no mesmo instante refaz a conta.
    const counted = await tx.displayItem.updateMany({
      where: { id: u.item.id, quantity: u.item.quantity },
      data: { quantity: { decrement: u.quantity } },
    });
    if (counted.count === 0) throw new DisplayError(`${u.item.product.name}: o saldo mudou durante o acerto. Conte de novo.`);
  }
  // Ocorrências: registro com motivo, fotos e responsável; perdas viram
  // movimento LOSS; devolução volta ao estoque da loja (movimento RETURN).
  for (const o of occurrences) {
    const charge = occurrenceCharge(o);
    await tx.displayOccurrence.create({
      data: {
        tenantId: actor.tenantId,
        displayId: display.id,
        settlementId: settlement.id,
        productId: o.item.productId,
        type: o.type,
        quantity: o.quantity,
        unitPrice: o.unitPrice,
        transferPrice: o.transferPrice,
        costPrice: o.costPrice,
        chargedToReseller: charge.chargedToReseller,
        chargedAmount: charge.charged,
        reason: o.reason,
        responsible: o.responsible,
        photos: o.photos,
        userId: actor.id,
      },
    });
    if (isLoss(o.type)) {
      await tx.displayMovement.create({
        data: {
          tenantId: actor.tenantId,
          displayId: display.id,
          productId: o.item.productId,
          type: "LOSS",
          quantity: o.quantity,
          unitPrice: o.unitPrice,
          transferPrice: o.transferPrice,
          costPrice: o.costPrice,
          settlementId: settlement.id,
          userId: actor.id,
        },
      });
    } else if (o.type === "RETURNED") {
      await tx.product.update({
        where: { id: o.item.productId },
        data: { stockQty: { increment: o.quantity } },
      });
      await tx.stockMovement.create({
        data: {
          tenantId: actor.tenantId,
          productId: o.item.productId,
          type: "IN",
          quantity: o.quantity,
          reason: `Devolvido na conferência do expositor ${display.code}`,
          userId: actor.id,
        },
      });
      await tx.displayMovement.create({
        data: {
          tenantId: actor.tenantId,
          displayId: display.id,
          productId: o.item.productId,
          type: "RETURN",
          quantity: o.quantity,
          unitPrice: o.unitPrice,
          settlementId: settlement.id,
          userId: actor.id,
        },
      });
    }
  }
  // Vendas do PDV já têm o movimento SOLD desde a hora da venda: só ligam ao acerto.
  if (saleMovementIds.length > 0) {
    await tx.displayMovement.updateMany({
      where: { id: { in: saleMovementIds }, settlementId: null },
      data: { settlementId: settlement.id },
    });
  }
  const costs = new Map(productCosts);
  const missingCosts = [...movementLines.keys()].filter((id) => !costs.has(id));
  if (missingCosts.length > 0) {
    for (const p of await tx.product.findMany({
      where: { tenantId: actor.tenantId, id: { in: missingCosts } },
      select: { id: true, costPrice: true },
    })) {
      costs.set(p.id, Number(p.costPrice));
    }
  }
  for (const [productId, line] of movementLines) {
    await tx.displayMovement.create({
      data: {
        tenantId: actor.tenantId,
        displayId: display.id,
        productId,
        type: "SOLD",
        quantity: line.quantity,
        unitPrice: round2(line.total / line.quantity),
        transferPrice: round2(line.transfer / line.quantity),
        commissionAmount: round2(line.total - line.transfer),
        costPrice: costs.get(productId) ?? null,
        settlementId: settlement.id,
        userId: actor.id,
      },
    });
  }

  return {
    settlementId: settlement.id,
    cardExcess,
    description: `${display.code}: ${itemsSold} un. vendidas${unregisteredItems ? ` (${unregisteredItems} sem registro)` : ""}, ${formatBRL(grossAmount)} vendido, ${formatBRL(netAmount)} a receber${remaining > 0 ? ` (${formatBRL(remaining)} pendente)` : ""}${cardExcess > 0 ? `, Eficaz BR devolve ${formatBRL(cardExcess)}` : ""}${describeOccurrences(occurrences)}`,
  };
}

/** Repasse por produto nas tabelas (combinado com o revendedor e padrão). */
async function loadTransferTables(
  tx: Tx | typeof prisma,
  tenantId: string,
  resellerId: string | null,
  productIds: string[]
) {
  const [defaults, perReseller] = await Promise.all([
    tx.resellerDefaultPrice.findMany({
      where: { tenantId, productId: { in: productIds }, transferPrice: { not: null } },
      select: { productId: true, transferPrice: true },
    }),
    resellerId
      ? tx.resellerProductPrice.findMany({
          where: { tenantId, resellerId, productId: { in: productIds }, transferPrice: { not: null } },
          select: { productId: true, transferPrice: true },
        })
      : Promise.resolve([]),
  ]);
  const toMap = (rows: { productId: string; transferPrice: unknown }[]) =>
    new Map<string, number>(rows.map((r) => [r.productId, Number(r.transferPrice)]));
  return { defaults: toMap(defaults), reseller: toMap(perReseller) };
}

/**
 * Repasse que vale hoje para cada item de expositor (ver `transfer.ts`) —
 * o mesmo da venda no PDV e do acerto.
 */
export async function resolveItemTransfers(
  tx: Tx | typeof prisma,
  tenantId: string,
  resellerId: string | null,
  items: { productId: string; unitPrice: unknown; transferPrice: unknown }[]
) {
  const tables = await loadTransferTables(tx, tenantId, resellerId, items.map((i) => i.productId));
  return new Map(
    items.map((i) => [
      i.productId,
      resolveTransferPrice({
        unitPrice: Number(i.unitPrice),
        itemTransfer: i.transferPrice === null || i.transferPrice === undefined ? null : Number(i.transferPrice),
        resellerTransfer: tables.reseller.get(i.productId) ?? null,
        defaultTransfer: tables.defaults.get(i.productId) ?? null,
      }),
    ])
  );
}

/**
 * Repasse de cada item, na ordem recebida. O mesmo produto pode ter repasses
 * diferentes em dois expositores da mesma pessoa, então não dá para usar o mapa
 * por produto. Só consulta as tabelas se algum item estiver sem repasse.
 */
export async function listItemTransfers(
  tx: Tx | typeof prisma,
  tenantId: string,
  resellerId: string | null,
  items: { productId: string; unitPrice: unknown; transferPrice: unknown }[]
) {
  const without = items.filter((i) => i.transferPrice === null || i.transferPrice === undefined);
  const tables = without.length > 0 ? await loadTransferTables(tx, tenantId, resellerId, without.map((i) => i.productId)) : null;
  return items.map((i) =>
    resolveTransferPrice({
      unitPrice: Number(i.unitPrice),
      itemTransfer: i.transferPrice === null || i.transferPrice === undefined ? null : Number(i.transferPrice),
      resellerTransfer: tables?.reseller.get(i.productId) ?? null,
      defaultTransfer: tables?.defaults.get(i.productId) ?? null,
    })
  );
}

/** Vendas do PDV de um expositor que ainda vão entrar no próximo acerto. */
export async function getPendingPdvSales(tenantId: string, displayId: string) {
  const sales = await prisma.resellerSale.findMany({
    where: { tenantId, displayId, settlementId: null, status: "COMPLETED" },
    include: { items: true },
    orderBy: { createdAt: "asc" },
  });
  const summary = summarizeLines(
    sales.flatMap((s) =>
      s.items.map((i) => ({
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        transferPrice: Number(i.transferPrice),
      }))
    )
  );
  // Débito e crédito passam na máquina da Eficaz BR: esse dinheiro já está com a loja.
  const card = round2(
    sales
      .filter((s) => s.paymentMethod === "DEBIT" || s.paymentMethod === "CREDIT")
      .reduce((acc, s) => acc + Number(s.total), 0)
  );
  return { count: sales.length, card, ...summary };
}

/** Vendas do portal sem acerto, por expositor: parte da Eficaz BR e o cartão que já caiu na loja. */
async function getOpenSalesByDisplay(tenantId: string) {
  const rows = await prisma.resellerSale.groupBy({
    by: ["displayId", "paymentMethod"],
    where: { tenantId, display: { channel: "DISPLAY" }, settlementId: null, status: "COMPLETED" },
    _sum: { transferTotal: true, total: true },
    _count: true,
  });
  const open = new Map<string, { transfer: number; card: number; sales: number }>();
  for (const row of rows) {
    const current = open.get(row.displayId) ?? { transfer: 0, card: 0, sales: 0 };
    const isCard = !isHeldByPartner("DISPLAY", row.paymentMethod);
    open.set(row.displayId, {
      transfer: round2(current.transfer + Number(row._sum.transferTotal ?? 0)),
      card: round2(current.card + (isCard ? Number(row._sum.total ?? 0) : 0)),
      sales: current.sales + row._count,
    });
  }
  return open;
}

/**
 * O que cada expositor deve agora, pela conta da ficha. Quem tem a receber da
 * loja entra como zero: não abate a dívida dos outros.
 */
function owedByDisplay(
  openSales: Awaited<ReturnType<typeof getOpenSalesByDisplay>>,
  settlements: (Pick<DisplaySettlement, "displayId" | "netAmount" | "paidAmount" | "dueDate" | "paidAt">)[]
) {
  return [...new Set([...openSales.keys(), ...settlements.map((s) => s.displayId)])].map((displayId) => {
    const open = openSales.get(displayId);
    const { balance, pendingSettlements } = computeDisplayBalance({
      openTransfer: open?.transfer ?? 0,
      card: open?.card ?? 0,
      settlements: settlements
        .filter((s) => s.displayId === displayId)
        .map((s) => ({ ...s, netAmount: Number(s.netAmount), paidAmount: Number(s.paidAmount) })),
    });
    const total = Math.max(0, balance);
    const settled = Math.min(total, pendingSettlements);
    return { displayId, total, settled, unsettled: round2(total - settled) };
  });
}

/** Saldo do expositor com a Eficaz BR agora (ver `computeDisplayBalance`). */
export async function getDisplayBalance(
  tenantId: string,
  displayId: string,
  pending: { transfer: number; card: number }
) {
  return balanceIn(prisma, tenantId, displayId, pending);
}

/** Acertos que ainda contam no saldo: em aberto ou pagos a mais. */
export const countsInBalance = (): Prisma.DisplaySettlementWhereInput => ({
  OR: [{ paidAt: null }, { paidAmount: { gt: prisma.displaySettlement.fields.netAmount } }],
});

async function balanceIn(
  db: Tx | typeof prisma,
  tenantId: string,
  displayId: string,
  pending: { transfer: number; card: number }
) {
  const settlements = await db.displaySettlement.findMany({
    where: { tenantId, displayId, ...countsInBalance() },
    select: { netAmount: true, paidAmount: true, dueDate: true, paidAt: true },
  });
  return computeDisplayBalance({
    openTransfer: pending.transfer,
    card: pending.card,
    settlements: settlements.map((s) => ({
      netAmount: Number(s.netAmount),
      paidAmount: Number(s.paidAmount),
      dueDate: s.dueDate,
      paidAt: s.paidAt,
    })),
  });
}

/**
 * Grava uma parcela num acerto e quita quando chega no valor dele. O que passar
 * fica no próprio acerto como saldo a favor do expositor; parcela negativa usa
 * esse saldo (próximo acerto ou comissão paga).
 */
async function paySettlement(
  tx: Tx,
  actor: Actor,
  settlement: Pick<DisplaySettlement, "id" | "netAmount" | "paidAmount" | "paidAt">,
  payment: { amount: number; method: PaymentMethod; notes?: string | null }
) {
  const paidAfter = round2(Number(settlement.paidAmount) + payment.amount);
  const settled = paidAfter >= Number(settlement.netAmount);
  // Condicional no valor pago lido: dois cliques não recebem duas vezes.
  const updated = await tx.displaySettlement.updateMany({
    where: { id: settlement.id, paidAt: settlement.paidAt ? { not: null } : null, paidAmount: settlement.paidAmount },
    data: {
      paidAmount: paidAfter,
      ...(settled && !settlement.paidAt ? { paidAt: new Date(), paymentMethod: payment.method } : {}),
    },
  });
  if (updated.count === 0) throw new DisplayError("Este acerto mudou agora há pouco. Atualize a tela.");
  await tx.settlementPayment.create({
    data: {
      tenantId: actor.tenantId,
      settlementId: settlement.id,
      amount: payment.amount,
      paymentMethod: payment.method,
      notes: payment.notes || null,
      userId: actor.id,
      createdAt: new Date(),
    },
  });
  return { paidAfter, settled };
}

/**
 * Reparte um valor pelos acertos em aberto do expositor: `first` e depois do mais
 * antigo ao mais novo. O que sobrar (`excess`) fica como saldo a favor dele.
 */
async function payOpenSettlements(
  tx: Tx,
  actor: Actor,
  displayId: string,
  payment: { amount: number; method: PaymentMethod; notes?: string | null; first?: string }
) {
  const open = await tx.displaySettlement.findMany({
    where: { tenantId: actor.tenantId, displayId, paidAt: null },
    orderBy: { createdAt: "asc" },
  });
  open.sort((a, b) => Number(b.id === payment.first) - Number(a.id === payment.first));
  let left = payment.amount;
  const slices: { settlement: DisplaySettlement; amount: number }[] = [];
  for (const settlement of open) {
    const amount = Math.min(left, round2(Number(settlement.netAmount) - Number(settlement.paidAmount)));
    if (amount <= 0) continue;
    slices.push({ settlement, amount });
    left = round2(left - amount);
    if (left <= 0) break;
  }
  const last = slices[slices.length - 1];
  if (left > 0 && last) {
    last.amount = round2(last.amount + left);
  } else if (left > 0) {
    const settlement = await tx.displaySettlement.findFirst({
      where: { tenantId: actor.tenantId, displayId, ...(payment.first ? { id: payment.first } : {}) },
      orderBy: { createdAt: "desc" },
    });
    if (!settlement) throw new DisplayError("Este expositor não deve nada agora.");
    slices.push({ settlement, amount: left });
  }
  for (const { settlement, amount } of slices) await paySettlement(tx, actor, settlement, { ...payment, amount });
  return { excess: left };
}

/** Acertos com saldo a favor do expositor, do mais antigo ao mais novo. */
async function listCredits(tx: Tx, tenantId: string, displayId: string) {
  const rows = await tx.displaySettlement.findMany({
    where: { tenantId, displayId, paidAmount: { gt: prisma.displaySettlement.fields.netAmount } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((settlement) => ({
    settlement,
    credit: settlementCredit({ netAmount: Number(settlement.netAmount), paidAmount: Number(settlement.paidAmount) }),
  }));
}

/** Usa o saldo a favor dele, de acertos anteriores, no acerto que acabou de ser feito. */
async function applyCredit(tx: Tx, actor: Actor, displayId: string, settlementId: string) {
  const target = await tx.displaySettlement.findUniqueOrThrow({ where: { id: settlementId } });
  let left = target.paidAt ? 0 : round2(Number(target.netAmount) - Number(target.paidAmount));
  let used = 0;
  const payment = { method: "STORE_CREDIT" as const, notes: CREDIT_PAYMENT_NOTE };
  for (const { settlement, credit } of left > 0 ? await listCredits(tx, actor.tenantId, displayId) : []) {
    const amount = Math.min(left, credit);
    if (amount <= 0) break;
    await paySettlement(tx, actor, settlement, { ...payment, amount: -amount });
    left = round2(left - amount);
    used = round2(used + amount);
  }
  if (used > 0) await paySettlement(tx, actor, target, { ...payment, amount: used });
}

/** Trava o expositor e acerta as vendas pendentes, para mexer no saldo com tudo contado. */
async function lockAndSettle(tx: Tx, actor: Actor, displayId: string) {
  // Um recebimento ou pagamento por vez neste expositor.
  await tx.$queryRaw`SELECT id FROM "displays" WHERE id = ${displayId} AND "tenantId" = ${actor.tenantId} FOR UPDATE`;
  // Motoboy tem outra conta (o Pix cai na loja): só expositor passa por aqui.
  const display = await tx.display.findFirst({
    where: { id: displayId, tenantId: actor.tenantId, channel: "DISPLAY" },
    select: { code: true, reseller: { select: { name: true } } },
  });
  if (!display) throw new DisplayError("Expositor não encontrado.");
  const pending = await tx.resellerSale.count({
    where: { tenantId: actor.tenantId, displayId, settlementId: null, status: "COMPLETED" },
  });
  if (pending > 0) await settleInTx(tx, actor, displayId, { counts: [] });
  const { balance } = await balanceIn(tx, actor.tenantId, displayId, { transfer: 0, card: 0 });
  return { who: `${display.code}${display.reseller ? ` — ${display.reseller.name}` : ""}`, balance };
}

const BALANCE_CHANGED = "A conta deste expositor mudou agora há pouco. Atualize a tela e confira o valor.";

/**
 * Recebe um valor do expositor, de uma vez (pedido do dono, 28/12/2026): as
 * vendas do portal ainda sem acerto são acertadas na hora, sem contagem, e o
 * valor abate os acertos em aberto, do mais antigo ao mais novo. Pode passar da
 * dívida (pedido do dono, 31/12/2026: ele entrega todo o dinheiro e recebe a
 * comissão depois), desde que `confirmedBalance` seja o saldo que a tela mostrou:
 * assim clique repetido não registra duas vezes.
 */
export async function receiveFromDisplay(
  actor: Actor,
  displayId: string,
  input: { amount: number; paymentMethod: PaymentMethod; confirmedBalance?: number }
) {
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const { who, balance: owed } = await lockAndSettle(tx, actor, displayId);
        const amount = round2(input.amount);
        if (!(amount > 0)) throw new DisplayError("Informe o valor recebido.");
        if (amount > owed && input.confirmedBalance === undefined) {
          throw new DisplayError(
            owed > 0 ? `O valor passa do que ele deve (${formatBRL(owed)}).` : "Este expositor não deve nada agora."
          );
        }
        if (input.confirmedBalance !== undefined && round2(input.confirmedBalance) !== owed) {
          throw new DisplayError(BALANCE_CHANGED);
        }

        await payOpenSettlements(tx, actor, displayId, { amount, method: input.paymentMethod });
        await recordDisplayCashReceipt(tx, actor, {
          amount,
          paymentMethod: input.paymentMethod,
          description: `Recebido do expositor ${who}`,
          settlementId: null,
        });
        const remaining = round2(owed - amount);
        return {
          remaining,
          description: `${who}: ${formatBRL(amount)} recebido${remaining > 0 ? `, ainda deve ${formatBRL(remaining)}` : remaining < 0 ? `, Eficaz BR fica devendo ${formatBRL(-remaining)}` : ", nada mais em aberto"}`,
        };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/**
 * Paga ao expositor o que a Eficaz BR deve a ele (comissão), por inteiro, e o
 * valor sai do Caixa dos Expositores. `amount` é o que a tela mostrou.
 */
export async function payDisplayCommission(
  actor: Actor,
  displayId: string,
  input: { amount: number; paymentMethod: PaymentMethod }
) {
  return run(() =>
    prisma.$transaction(
      async (tx) => {
        const { who, balance } = await lockAndSettle(tx, actor, displayId);
        const amount = round2(-balance);
        if (amount <= 0) throw new DisplayError("A Eficaz BR não deve nada a este expositor agora.");
        if (round2(input.amount) !== amount) throw new DisplayError(BALANCE_CHANGED);

        let left = amount;
        for (const { settlement, credit } of await listCredits(tx, actor.tenantId, displayId)) {
          const slice = Math.min(left, credit);
          if (slice <= 0) break;
          await paySettlement(tx, actor, settlement, { amount: -slice, method: input.paymentMethod });
          left = round2(left - slice);
        }
        if (left > 0) throw new DisplayError(BALANCE_CHANGED);
        const error = await recordDisplayCashPayout(tx, actor, {
          amount,
          paymentMethod: input.paymentMethod,
          description: `Comissão paga ao expositor ${who}`,
        });
        if (error) throw new DisplayError(error);
        return { description: `${who}: comissão de ${formatBRL(amount)} paga` };
      },
      { timeout: 20_000, maxWait: 10_000 }
    )
  );
}

/** Recebe um acerto que ficou "a receber". */
export async function receiveSettlement(
  actor: Actor,
  settlementId: string,
  paymentMethod: PaymentMethod,
  options: { amount?: number; notes?: string | null; requestKey?: string } = {}
) {
  return run(() =>
    longTransaction(async (tx) => {
      const settlement = await tx.displaySettlement.findFirst({
        where: { id: settlementId, tenantId: actor.tenantId },
        include: { display: { select: { code: true, channel: true } }, reseller: { select: { name: true } } },
      });
      // Acerto de motoboy tem tela e caixa próprios (BR Mobile).
      if (!settlement || settlement.display.channel === "MOBILE") throw new DisplayError("Acerto não encontrado.");
      if (settlement.paidAt) throw new DisplayError("Este acerto já foi recebido.");
      if (!(await claimOperation(tx, actor.tenantId, options.requestKey))) throw new DisplayError(ALREADY_DONE);

      const netAmount = Number(settlement.netAmount);
      const paidBefore = Number(settlement.paidAmount);
      const outstanding = settlementOutstanding({ netAmount, paidAmount: paidBefore, paidAt: null });
      const amount = round2(options.amount ?? outstanding);
      if (!(amount > 0)) throw new DisplayError("Informe o valor recebido.");
      if (amount > outstanding) {
        throw new DisplayError(`O valor passa do que falta receber (${formatBRL(outstanding)}).`);
      }
      const { paidAfter, settled } = await paySettlement(tx, actor, settlement, {
        amount,
        method: paymentMethod,
        notes: options.notes,
      });
      await recordDisplayCashReceipt(tx, actor, {
        amount,
        paymentMethod,
        description: `Acerto expositor ${settlement.display.code}${settlement.reseller ? ` — ${settlement.reseller.name}` : ""}`,
        settlementId: settlement.id,
      });

      return {
        settled,
        remaining: round2(netAmount - paidAfter),
        description: settled
          ? `${settlement.display.code}: ${formatBRL(amount)} recebido — acerto quitado (${formatBRL(netAmount)})`
          : `${settlement.display.code}: parcela de ${formatBRL(amount)} recebida — faltam ${formatBRL(round2(netAmount - paidAfter))}`,
      };
    })
  );
}

/** Números do painel: mercadoria parada nos expositores e o que falta receber. */
/**
 * Vendas do PDV do portal (sem as canceladas) por expositor: hoje, 3 e 7 dias.
 * Expositor sem venda no período não aparece no Map.
 */
export async function getDisplaySalesPeriods(tenantId: string, displayId?: string, now = new Date()) {
  const sales = await prisma.resellerSale.findMany({
    where: {
      tenantId,
      displayId,
      display: { channel: "DISPLAY" },
      status: "COMPLETED",
      createdAt: { gte: salesPeriodsStart(now) },
    },
    select: { displayId: true, createdAt: true, total: true, itemsCount: true, paymentMethod: true },
  });
  const byDisplay = Map.groupBy(sales, (s) => s.displayId);
  return new Map(
    [...byDisplay].map(([id, rows]) => [
      id,
      summarizeSalesPeriods(rows.map((s) => ({ ...s, total: Number(s.total) })), now),
    ])
  );
}

/** Vendas de um expositor entre duas datas (inclusivas), escolhidas na ficha. */
export async function getDisplaySalesBetween(tenantId: string, displayId: string, period: { from: string; to: string }) {
  const { start, end } = periodRange(period.from, period.to);
  const sales = await prisma.resellerSale.findMany({
    where: { tenantId, displayId, status: "COMPLETED", createdAt: { gte: start, lt: end } },
    select: { createdAt: true, total: true, itemsCount: true, paymentMethod: true },
  });
  return summarizeSales(
    sales.map((s) => ({ ...s, total: Number(s.total) })),
    { days: 0, label: "Selecionar período", ...period }
  );
}

export async function getDisplaysOverview(tenantId: string) {
  // Dia 1 do mês no fuso da loja — nunca no relógio do servidor (UTC na Vercel).
  const monthStart = monthRange(currentMonthStartISO()).start;

  const [displays, monthSales, resellerCounts, unsettledPdv, openSettlements] = await Promise.all([
    prisma.display.findMany({
      where: { tenantId, channel: "DISPLAY" },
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
      where: { tenantId, display: { channel: "DISPLAY" }, createdAt: { gte: monthStart } },
      _sum: { grossAmount: true, netAmount: true, itemsSold: true },
    }),
    prisma.reseller.groupBy({ by: ["status"], where: { tenantId, channel: "DISPLAY" }, _count: true }),
    getOpenSalesByDisplay(tenantId),
    prisma.displaySettlement.findMany({
      where: { tenantId, display: { channel: "DISPLAY" }, ...countsInBalance() },
      select: { displayId: true, netAmount: true, paidAmount: true, dueDate: true, paidAt: true },
    }),
  ]);
  const owed = owedByDisplay(unsettledPdv, openSettlements);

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
      /** Produtos deste expositor ainda sem custo: o custo acima está incompleto. */
      missingCost: d.items.filter((i) => i.quantity > 0 && Number(i.product.costPrice) <= 0).length,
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
      // Os dois valores somados dão o total a receber, igual ao das fichas e dos indicadores.
      pendingAmount: round2(owed.reduce((acc, o) => acc + o.settled, 0)),
      pendingCount: openSettlements.filter((s) => !s.paidAt).length,
      /** O que falta receber das vendas do portal sem acerto, já sem o cartão que caiu na loja e o saldo a favor dele. */
      unsettledPdvTransfer: round2(owed.reduce((acc, o) => acc + o.unsettled, 0)),
      unsettledPdvSales: [...unsettledPdv.values()].reduce((acc, o) => acc + o.sales, 0),
      monthGross: Number(monthSales._sum.grossAmount ?? 0),
      monthNet: Number(monthSales._sum.netAmount ?? 0),
      monthItems: monthSales._sum.itemsSold ?? 0,
    },
    resellerCounts: Object.fromEntries(resellerCounts.map((r) => [r.status, r._count])) as Partial<
      Record<ResellerStatus, number>
    >,
  };
}

// ---------------------------------------------------------------------------
// Tabelas de preço e repasse. Na carga, vale nesta ordem: o combinado com o
// revendedor → o padrão de revendedor → (preço) o preço da loja / (repasse)
// nenhum, a definir na hora.
// ---------------------------------------------------------------------------

export type PricedProduct = {
  id: string;
  name: string;
  internalCode: string | null;
  barcode: string | null;
  imageUrl: string | null;
  costPrice: number;
  salePrice: number;
  stockQty: number;
  defaultPrice: number | null;
  defaultTransfer: number | null;
  resellerPrice: number | null;
  resellerTransfer: number | null;
};

/** Preço de venda sugerido para a carga, seguindo a prioridade acima. */
export function suggestedResellerPrice(p: Pick<PricedProduct, "salePrice" | "defaultPrice" | "resellerPrice">) {
  return p.resellerPrice ?? p.defaultPrice ?? p.salePrice;
}

/** Repasse sugerido para a carga (nulo = ainda não definido em tabela). */
export function suggestedTransferPrice(p: Pick<PricedProduct, "defaultTransfer" | "resellerTransfer">) {
  return p.resellerTransfer ?? p.defaultTransfer;
}

const toNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

/** Produtos ativos da loja com preços e repasses de revenda já resolvidos. */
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
      internalCode: true,
      barcode: true,
      images: { select: { url: true }, orderBy: { order: "asc" }, take: 1 },
      costPrice: true,
      salePrice: true,
      stockQty: true,
      resellerDefaultPrice: { select: { price: true, transferPrice: true } },
      ...(options.resellerId && {
        resellerPrices: {
          where: { resellerId: options.resellerId },
          select: { price: true, transferPrice: true },
        },
      }),
    },
    orderBy: { name: "asc" },
  });
  return products.map((p) => {
    const own =
      "resellerPrices" in p && Array.isArray(p.resellerPrices)
        ? (p.resellerPrices[0] as { price: unknown; transferPrice: unknown } | undefined)
        : undefined;
    return {
      id: p.id,
      name: p.name,
      internalCode: p.internalCode,
      barcode: p.barcode,
      imageUrl: p.images[0]?.url ?? null,
      costPrice: Number(p.costPrice),
      salePrice: Number(p.salePrice),
      stockQty: p.stockQty,
      defaultPrice: toNumber(p.resellerDefaultPrice?.price),
      defaultTransfer: toNumber(p.resellerDefaultPrice?.transferPrice),
      resellerPrice: toNumber(own?.price),
      resellerTransfer: toNumber(own?.transferPrice),
    };
  });
}

type PriceFields = { price?: number | null; transferPrice?: number | null };

function mergeFields(current: { price: unknown; transferPrice: unknown } | null, fields: PriceFields) {
  return {
    price: fields.price !== undefined ? fields.price : toNumber(current?.price),
    transferPrice: fields.transferPrice !== undefined ? fields.transferPrice : toNumber(current?.transferPrice),
  };
}

/**
 * Grava preço de venda e/ou repasse padrão de revendedor de um produto.
 * Campo ausente não mexe; nulo apaga. Sem nenhum dos dois, a linha some.
 */
export async function setDefaultResellerPrice(tenantId: string, productId: string, fields: PriceFields) {
  const product = await prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } });
  if (!product) return { ok: false, error: "Produto não encontrado." } as const;
  const current = await prisma.resellerDefaultPrice.findUnique({ where: { productId } });
  const next = mergeFields(current, fields);
  if (next.price !== null && next.transferPrice !== null && next.transferPrice > next.price) {
    return { ok: false, error: "O repasse não pode ser maior que o preço de venda." } as const;
  }
  if (next.price === null && next.transferPrice === null) {
    await prisma.resellerDefaultPrice.deleteMany({ where: { productId, tenantId } });
  } else {
    await prisma.resellerDefaultPrice.upsert({
      where: { productId },
      create: { tenantId, productId, ...next },
      update: next,
    });
  }
  return { ok: true } as const;
}

/** Igual ao padrão, mas combinado com um revendedor. */
export async function setResellerProductPrice(
  tenantId: string,
  resellerId: string,
  productId: string,
  fields: PriceFields
) {
  const [reseller, product] = await Promise.all([
    prisma.reseller.findFirst({ where: { id: resellerId, tenantId }, select: { id: true } }),
    prisma.product.findFirst({ where: { id: productId, tenantId }, select: { id: true } }),
  ]);
  if (!reseller || !product) return { ok: false, error: "Revendedor ou produto não encontrado." } as const;
  const current = await prisma.resellerProductPrice.findUnique({
    where: { resellerId_productId: { resellerId, productId } },
  });
  const next = mergeFields(current, fields);
  if (next.price !== null && next.transferPrice !== null && next.transferPrice > next.price) {
    return { ok: false, error: "O repasse não pode ser maior que o preço de venda." } as const;
  }
  if (next.price === null && next.transferPrice === null) {
    await prisma.resellerProductPrice.deleteMany({ where: { resellerId, productId, tenantId } });
  } else {
    await prisma.resellerProductPrice.upsert({
      where: { resellerId_productId: { resellerId, productId } },
      create: { tenantId, resellerId, productId, ...next },
      update: next,
    });
  }
  return { ok: true } as const;
}

/** Resumo das ocorrências para a auditoria do acerto. */
function describeOccurrences(
  occurrences: { type: OccurrenceType; quantity: number; item: { product: { name: string } }; chargeReseller: boolean }[]
) {
  const parts = occurrences
    .filter((o) => o.type !== "UNREGISTERED_SALE")
    .map(
      (o) =>
        `${o.quantity}x ${o.item.product.name} ${OCCURRENCE_LABELS[o.type].toLowerCase()}${
          isLoss(o.type) ? (o.chargeReseller ? " (cobrado do representante)" : " (absorvido pela Eficaz BR)") : ""
        }`
    );
  return parts.length > 0 ? `. Ocorrências: ${parts.join("; ")}` : "";
}

// ---------------------------------------------------------------- Controle financeiro

/**
 * Posição financeira do revendedor (ver `financial.ts`): mercadoria
 * consignada pelo repasse, repasse em aberto, acertos pendentes/vencidos e
 * limite. Fonte única para cadastro, alertas, portal e bloqueio.
 */
export async function getResellerFinancialPosition(
  tenantId: string,
  resellerId: string,
  client: Tx | typeof prisma = prisma,
  now = new Date()
) {
  const [reseller, items, open, settlements] = await Promise.all([
    client.reseller.findFirst({
      where: { id: resellerId, tenantId },
      select: { creditLimit: true, blockRestockWhenOverdue: true, blockRestockWhenOverLimit: true },
    }),
    client.displayItem.findMany({
      where: { tenantId, quantity: { gt: 0 }, display: { resellerId, status: { not: "RETIRED" } } },
      select: { productId: true, quantity: true, unitPrice: true, transferPrice: true },
    }),
    client.resellerSale.groupBy({
      by: ["paymentMethod"],
      where: { tenantId, resellerId, status: "COMPLETED", settlementId: null },
      _sum: { transferTotal: true, total: true },
    }),
    // Só expositor: o acerto do motoboy tem sinal e é tratado em `getOpenBalance`.
    client.displaySettlement.findMany({
      where: { tenantId, resellerId, display: { channel: "DISPLAY" }, ...countsInBalance() },
      select: { netAmount: true, paidAmount: true, dueDate: true, paidAt: true },
    }),
  ]);
  const transfers = await listItemTransfers(client, tenantId, resellerId, items);
  const consigned = items.reduce((acc, i, index) => acc + i.quantity * transfers[index], 0);
  const position = computeFinancialPosition({
    consigned,
    openTransfer: open.reduce((acc, row) => acc + Number(row._sum.transferTotal ?? 0), 0),
    card: open
      .filter((row) => !isHeldByPartner("DISPLAY", row.paymentMethod))
      .reduce((acc, row) => acc + Number(row._sum.total ?? 0), 0),
    settlements: settlements.map((s) => ({
      netAmount: Number(s.netAmount),
      paidAmount: Number(s.paidAmount),
      dueDate: s.dueDate,
      paidAt: s.paidAt,
    })),
    creditLimit: reseller?.creditLimit != null ? Number(reseller.creditLimit) : null,
    now,
  });
  return {
    ...position,
    restockBlockedReason: reseller ? restockBlockReason(position, reseller) : null,
  };
}

/** Pagamentos (parcelas) dos acertos de um revendedor, mais recentes primeiro. */
export async function listSettlementPayments(tenantId: string, resellerId: string, take = 50) {
  const payments = await prisma.settlementPayment.findMany({
    // Saldo que passou de um acerto para outro aparece uma vez só, no que ele quitou.
    where: { tenantId, settlement: { resellerId }, NOT: { notes: CREDIT_PAYMENT_NOTE, amount: { lt: 0 } } },
    orderBy: { paidAt: "desc" },
    take,
    include: {
      settlement: { select: { id: true, createdAt: true, netAmount: true, display: { select: { code: true } } } },
      user: { select: { name: true } },
    },
  });
  return payments.map((p) => ({
    id: p.id,
    amount: Number(p.amount),
    paymentMethod: p.paymentMethod,
    paidAt: p.paidAt,
    notes: p.notes,
    userName: p.user?.name ?? null,
    settlementId: p.settlement.id,
    settlementDate: p.settlement.createdAt,
    settlementAmount: Number(p.settlement.netAmount),
    displayCode: p.settlement.display.code,
  }));
}

/** Alertas da rede: revendedores com acerto vencido ou limite estourado/perto. */
export async function getFinancialAlerts(tenantId: string) {
  const resellers = await prisma.reseller.findMany({
    where: {
      tenantId,
      channel: "DISPLAY",
      OR: [{ creditLimit: { not: null } }, { settlements: { some: { paidAt: null } } }],
    },
    select: { id: true, name: true },
  });
  const now = new Date();
  const rows = await Promise.all(
    resellers.map(async (r) => ({ ...r, position: await getResellerFinancialPosition(tenantId, r.id, prisma, now) }))
  );
  return rows
    .filter((r) => r.position.overdue || r.position.overLimit || r.position.nearLimit)
    .map((r) => ({
      id: r.id,
      name: r.name,
      overdue: r.position.overdue,
      overdueAmount: r.position.overdueAmount,
      overLimit: r.position.overLimit,
      nearLimit: r.position.nearLimit,
      exposure: r.position.exposure,
      creditLimit: r.position.creditLimit,
    }));
}

// ---------------------------------------------------------------- Reposição inteligente

/**
 * Sugestão de reposição do expositor (ver `restock.ts`): estoque mínimo,
 * giro dos últimos 30 dias (PDV + venda não registrada), o que já foi pedido
 * e o estoque central. Só sugere — a carga/pedido pede confirmação.
 */
export async function getRestockSuggestions(tenantId: string, displayId: string, now = new Date()) {
  const since = new Date(now.getTime() - RESTOCK_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const display = await prisma.display.findFirst({
    where: { id: displayId, tenantId },
    select: { id: true, resellerId: true },
  });
  if (!display) return [];
  const [items, pdvSold, unregistered, pending] = await Promise.all([
    prisma.displayItem.findMany({
      where: { displayId: display.id },
      include: { product: { select: { name: true, stockQty: true, active: true } } },
    }),
    prisma.resellerSaleItem.groupBy({
      by: ["productId"],
      where: { sale: { displayId: display.id, status: "COMPLETED", createdAt: { gte: since } } },
      _sum: { quantity: true },
    }),
    prisma.displayOccurrence.groupBy({
      by: ["productId"],
      where: { displayId: display.id, type: "UNREGISTERED_SALE", createdAt: { gte: since } },
      _sum: { quantity: true },
    }),
    display.resellerId
      ? prisma.restockRequestItem.findMany({
          where: {
            request: {
              tenantId,
              resellerId: display.resellerId,
              status: { in: ["OPEN", "PARTIAL"] },
              OR: [{ displayId: display.id }, { displayId: null }],
            },
          },
          select: { productId: true, quantity: true, fulfilledQuantity: true },
        })
      : Promise.resolve([]),
  ]);
  const sold = new Map<string, number>();
  for (const row of [...pdvSold, ...unregistered]) {
    sold.set(row.productId, (sold.get(row.productId) ?? 0) + (row._sum.quantity ?? 0));
  }
  const requested = new Map<string, number>();
  for (const p of pending) {
    requested.set(p.productId, (requested.get(p.productId) ?? 0) + Math.max(0, p.quantity - p.fulfilledQuantity));
  }
  return suggestRestock(
    items
      .filter((i) => i.product.active)
      .map((i) => ({
        productId: i.productId,
        name: i.product.name,
        onDisplay: i.quantity,
        minQuantity: i.minQuantity,
        soldInWindow: sold.get(i.productId) ?? 0,
        centralStock: Math.max(0, i.product.stockQty),
        pendingRequested: requested.get(i.productId) ?? 0,
      }))
  );
}

/** Estoque mínimo de um produto no expositor. */
export async function setDisplayItemMinQuantity(actor: Actor, displayId: string, productId: string, minQuantity: number) {
  if (!Number.isInteger(minQuantity) || minQuantity < 0 || minQuantity > 9999) {
    return { ok: false, error: "Mínimo inválido." } as const;
  }
  const item = await prisma.displayItem.findFirst({
    where: { displayId, productId, tenantId: actor.tenantId },
    select: { id: true, product: { select: { name: true } }, display: { select: { code: true } } },
  });
  if (!item) return { ok: false, error: "Produto não está neste expositor." } as const;
  await prisma.displayItem.update({ where: { id: item.id }, data: { minQuantity } });
  return { ok: true, description: `Mínimo de ${item.product.name} em ${item.display.code}: ${minQuantity}` } as const;
}

// ---------------------------------------------------------------- Indicadores (Etapa 7)

/** Indicadores gerenciais da rede no período [start, end) — usa custo: só Admin. */
export async function getDisplayIndicators(tenantId: string, start: Date, end: Date) {
  const [movements, occurrences, payments, openSales, pendingSettlements, stock, displays, salesByMethod, rates] = await Promise.all([
    prisma.displayMovement.findMany({
      where: {
        tenantId,
        display: { channel: "DISPLAY" },
        type: { in: ["SOLD", "SALE_CANCEL"] },
        createdAt: { gte: start, lt: end },
      },
      select: {
        type: true,
        displayId: true,
        productId: true,
        quantity: true,
        unitPrice: true,
        transferPrice: true,
        commissionAmount: true,
        costPrice: true,
        product: { select: { name: true, costPrice: true } },
        display: { select: { code: true, reseller: { select: { name: true } } } },
      },
    }),
    prisma.displayOccurrence.findMany({
      where: { tenantId, display: { channel: "DISPLAY" }, createdAt: { gte: start, lt: end } },
      select: {
        type: true,
        displayId: true,
        quantity: true,
        unitPrice: true,
        chargedToReseller: true,
        chargedAmount: true,
        costPrice: true,
        product: { select: { costPrice: true } },
      },
    }),
    prisma.settlementPayment.aggregate({
      where: { tenantId, settlement: { display: { channel: "DISPLAY" } }, paidAt: { gte: start, lt: end } },
      _sum: { amount: true },
    }),
    getOpenSalesByDisplay(tenantId),
    prisma.displaySettlement.findMany({
      where: { tenantId, display: { channel: "DISPLAY" }, ...countsInBalance() },
      select: { displayId: true, netAmount: true, paidAmount: true, dueDate: true, paidAt: true },
    }),
    prisma.displayItem.findMany({
      where: { tenantId, quantity: { gt: 0 }, display: { channel: "DISPLAY", status: { not: "RETIRED" } } },
      select: { displayId: true, quantity: true, product: { select: { costPrice: true } } },
    }),
    prisma.display.findMany({
      where: { tenantId, channel: "DISPLAY", status: { not: "RETIRED" } },
      select: { id: true, code: true, acquisitionCost: true, createdAt: true, reseller: { select: { name: true } } },
    }),
    prisma.resellerSale.groupBy({
      by: ["paymentMethod"],
      where: { tenantId, reseller: { channel: "DISPLAY" }, status: "COMPLETED", createdAt: { gte: start, lt: end } },
      _sum: { total: true },
    }),
    getMachineRates(tenantId),
  ]);

  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const receivable = owedByDisplay(openSales, pendingSettlements).reduce((acc, o) => acc + o.total, 0);
  const periodDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));

  return computeIndicators({
    movements: movements.map((m) => ({
      type: m.type as "SOLD" | "SALE_CANCEL",
      displayId: m.displayId,
      displayCode: m.display.code,
      resellerName: m.display.reseller?.name ?? null,
      productId: m.productId,
      productName: m.product.name,
      quantity: m.quantity,
      unitPrice: Number(m.unitPrice),
      transferPrice: num(m.transferPrice),
      commissionAmount: num(m.commissionAmount),
      costPrice: num(m.costPrice),
      currentCost: Number(m.product.costPrice ?? 0),
    })),
    occurrences: occurrences.map((o) => ({
      type: o.type,
      displayId: o.displayId,
      quantity: o.quantity,
      unitPrice: Number(o.unitPrice),
      chargedToReseller: o.chargedToReseller,
      chargedAmount: Number(o.chargedAmount),
      costPrice: num(o.costPrice),
      currentCost: Number(o.product.costPrice ?? 0),
    })),
    received: Number(payments._sum.amount ?? 0),
    receivable,
    stockAtCost: stock.reduce((acc, i) => acc + i.quantity * Number(i.product.costPrice ?? 0), 0),
    displaysCost: displays.reduce((acc, d) => acc + Number(d.acquisitionCost ?? 0), 0),
    displaysCostInPeriod: displays
      .filter((d) => d.createdAt >= start && d.createdAt < end)
      .reduce((acc, d) => acc + Number(d.acquisitionCost ?? 0), 0),
    periodDays,
    salesByMethod: salesByMethod.map((row) => ({ paymentMethod: row.paymentMethod, total: Number(row._sum.total ?? 0) })),
    rates,
    displayCapital: displays.map((d) => ({
      displayId: d.id,
      code: d.code,
      resellerName: d.reseller?.name ?? null,
      stockAtCost: stock
        .filter((i) => i.displayId === d.id)
        .reduce((acc, i) => acc + i.quantity * Number(i.product.costPrice ?? 0), 0),
      displayCost: Number(d.acquisitionCost ?? 0),
    })),
  });
}

// ---------------------------------------------------------------- Mapa da rede (Etapa 8)

/** Pontos da rede para o mapa: cor, motivo e resumo do popup. */
export async function getNetworkMapPoints(tenantId: string, now = new Date()) {
  const DAY = 24 * 60 * 60 * 1000;
  const since = new Date(now.getTime() - 30 * DAY);
  const resellers = await prisma.reseller.findMany({
    where: { tenantId, channel: "DISPLAY", status: { not: "INACTIVE" } },
    select: {
      id: true,
      name: true,
      status: true,
      phone: true,
      addressStreet: true,
      addressNumber: true,
      addressCity: true,
      addressState: true,
      latitude: true,
      longitude: true,
      displays: {
        where: { status: { not: "RETIRED" } },
        select: {
          id: true,
          code: true,
          items: { where: { quantity: { gt: 0 } }, select: { quantity: true, unitPrice: true } },
        },
        orderBy: { code: "asc" },
      },
    },
    orderBy: { name: "asc" },
  });
  const displayIds = resellers.flatMap((r) => r.displays.map((d) => d.id));
  const [sales, lastSettlements, lastLoads] = await Promise.all([
    prisma.resellerSale.groupBy({
      by: ["resellerId"],
      where: { tenantId, status: "COMPLETED", createdAt: { gte: since } },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.displaySettlement.groupBy({
      by: ["resellerId"],
      where: { tenantId, resellerId: { not: null } },
      _max: { createdAt: true },
    }),
    prisma.displayMovement.groupBy({
      by: ["displayId"],
      where: { tenantId, type: "LOAD", displayId: { in: displayIds } },
      _max: { createdAt: true },
    }),
  ]);
  const salesBy = new Map(sales.map((s) => [s.resellerId, { total: Number(s._sum.total ?? 0), count: s._count._all }]));
  const settledBy = new Map(lastSettlements.map((s) => [s.resellerId, s._max.createdAt]));
  const loadedBy = new Map(lastLoads.map((l) => [l.displayId, l._max.createdAt]));

  return Promise.all(
    resellers.map(async (r) => {
      const active = r.status === "ACTIVE";
      const [finance, suggestionLists] = await Promise.all([
        active ? getResellerFinancialPosition(tenantId, r.id, prisma, now) : Promise.resolve(null),
        active ? Promise.all(r.displays.map((d) => getRestockSuggestions(tenantId, d.id, now))) : Promise.resolve([]),
      ]);
      const visits = [settledBy.get(r.id), ...r.displays.map((d) => loadedBy.get(d.id))].filter(
        (d): d is Date => d instanceof Date
      );
      const lastVisit = visits.length > 0 ? new Date(Math.max(...visits.map((d) => d.getTime()))) : null;
      const daysSinceVisit = lastVisit ? Math.floor((now.getTime() - lastVisit.getTime()) / DAY) : null;
      const suggestedUnits = suggestionLists.flat().reduce((acc, s) => acc + s.suggested, 0);
      const { color, reasons } = pinColor({
        status: r.status,
        overdue: finance?.overdue ?? false,
        overLimit: finance?.overLimit ?? false,
        restockSuggested: suggestedUnits > 0,
        hasDisplays: r.displays.length > 0,
        daysSinceVisit,
      });
      const stockUnits = r.displays.reduce((acc, d) => acc + d.items.reduce((a, i) => a + i.quantity, 0), 0);
      const stockValue = r.displays.reduce(
        (acc, d) => acc + d.items.reduce((a, i) => a + i.quantity * Number(i.unitPrice), 0),
        0
      );
      return {
        id: r.id,
        name: r.name,
        status: r.status,
        address: [
          [r.addressStreet, r.addressNumber].filter(Boolean).join(", "),
          [r.addressCity, r.addressState].filter(Boolean).join("/"),
        ]
          .filter(Boolean)
          .join(" — "),
        latitude: r.latitude,
        longitude: r.longitude,
        color,
        reasons,
        displays: r.displays.map((d) => ({ id: d.id, code: d.code })),
        sales30d: round2(salesBy.get(r.id)?.total ?? 0),
        salesCount30d: salesBy.get(r.id)?.count ?? 0,
        stockUnits,
        stockValue: round2(stockValue),
        pendingTransfer: finance ? finance.owed : 0,
        suggestedUnits,
        lastVisit: lastVisit ? lastVisit.toISOString() : null,
        daysSinceVisit,
      };
    })
  );
}

export type NetworkMapPoint = Awaited<ReturnType<typeof getNetworkMapPoints>>[number];
