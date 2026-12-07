/**
 * Rede de Expositores v2 — testes das melhorias (movimento na hora da venda,
 * descontos/brindes, clientes, perdas, financeiro, reposição). Banco
 * `dev-local`, fixture própria, apagada ao final.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { settleDisplay } from "@/modules/displays/display-service";
import bcrypt from "bcryptjs";
import { cancelResellerSale, createResellerSale, editResellerSale } from "./pdv-service";

const SUBDOMAIN = "qa-rede-v2-test";

let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let resellerId: string;
let otherResellerId: string;
let displayId: string;
let otherDisplayId: string;
let cabo: string;
let fone: string;

const sale = (
  items: { productId: string; quantity: number; discount?: { type: "AMOUNT" | "PERCENT"; value: number } }[],
  extra: Record<string, unknown> = {}
) => ({
  displayId,
  clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
  paymentMethod: "PIX",
  items,
  ...extra,
});

async function qty(productId: string, display = displayId) {
  return (await prisma.displayItem.findFirstOrThrow({ where: { displayId: display, productId } })).quantity;
}

beforeAll(async () => {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) await prisma.tenant.delete({ where: { id: previous.id } });

  tenantId = (
    await prisma.tenant.create({ data: { name: "QA Rede v2", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` } })
  ).id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `admin2@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };
  cabo = (
    await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 25, costPrice: 6, stockQty: 40 } })
  ).id;
  fone = (await prisma.product.create({ data: { tenantId, name: "Fone QA", salePrice: 40, costPrice: 15, stockQty: 10 } }))
    .id;
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: "Ponto A", status: "ACTIVE" } })).id;
  otherResellerId = (await prisma.reseller.create({ data: { tenantId, name: "Ponto B", status: "ACTIVE" } })).id;
  displayId = (await prisma.display.create({ data: { tenantId, code: "EXP-001", resellerId, status: "INSTALLED" } })).id;
  otherDisplayId = (
    await prisma.display.create({ data: { tenantId, code: "EXP-002", resellerId: otherResellerId, status: "INSTALLED" } })
  ).id;
  await prisma.displayItem.createMany({
    data: [
      { tenantId, displayId, productId: cabo, quantity: 20, unitPrice: 20, transferPrice: 9 },
      { tenantId, displayId, productId: fone, quantity: 5, unitPrice: 40, transferPrice: 25 },
      { tenantId, displayId: otherDisplayId, productId: cabo, quantity: 5, unitPrice: 22, transferPrice: 10 },
    ],
  });
});

afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
  await prisma.resellerLoginAttempt.deleteMany({
    where: { username: { in: [`pin:${resellerId}`, `pin:${otherResellerId}`] } },
  });
});

describe("Etapa 1 — movimento do expositor no momento da venda", () => {
  it("venda do portal grava SOLD na hora, com custo, ligado à venda e sem usuário da loja", async () => {
    const r = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 2 }]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const movements = await prisma.displayMovement.findMany({ where: { resellerSaleId: r.data.id } });
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ type: "SOLD", quantity: 2, userId: null, settlementId: null });
    expect(Number(movements[0].unitPrice)).toBe(20);
    expect(Number(movements[0].transferPrice)).toBe(9);
    expect(Number(movements[0].costPrice)).toBe(6);
    const item = await prisma.resellerSaleItem.findFirstOrThrow({ where: { saleId: r.data.id } });
    expect(Number(item.costPrice)).toBe(6);
  });

  it("cancelamento grava SALE_CANCEL e mantém o SOLD no histórico", async () => {
    const r = await createResellerSale(tenantId, resellerId, sale([{ productId: fone, quantity: 1 }]));
    if (!r.ok) throw new Error(r.error);
    expect(await qty(fone)).toBe(4);
    const c = await cancelResellerSale(tenantId, resellerId, r.data.id, "cliente desistiu");
    expect(c.ok).toBe(true);
    expect(await qty(fone)).toBe(5);
    const types = (await prisma.displayMovement.findMany({ where: { resellerSaleId: r.data.id } })).map((m) => m.type);
    expect(types.sort()).toEqual(["SALE_CANCEL", "SOLD"]);
  });

  it("acerto liga os movimentos das vendas sem duplicar e só cria SOLD para o vendido sem registro", async () => {
    const before = await prisma.displayMovement.count({ where: { displayId, type: "SOLD" } });
    const cabos = await qty(cabo); // 18
    const fones = await qty(fone); // 5
    const s = await settleDisplay(actor, displayId, {
      counts: [
        { productId: cabo, remaining: cabos - 1 },
        { productId: fone, remaining: fones },
      ],
      paymentMethod: "PIX",
    });
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    const after = await prisma.displayMovement.findMany({ where: { displayId, type: "SOLD" } });
    // +1 só: o cabo que faltou sem registro. A venda do portal não ganha outro SOLD.
    expect(after.length).toBe(before + 1);
    const linked = after.filter((m) => m.settlementId === s.data.settlementId);
    expect(linked.map((m) => m.quantity).sort()).toEqual([1, 2]);
    const unregistered = linked.find((m) => m.resellerSaleId === null)!;
    expect(unregistered.userId).toBe(actor.id);
    expect(Number(unregistered.costPrice)).toBe(6);

    const settlement = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: s.data.settlementId } });
    // 2 vendidos no PDV + 1 sem registro = 3 un.; repasse 3 × 9 = 27; a venda cancelada não entra.
    expect(settlement.itemsSold).toBe(3);
    expect(Number(settlement.netAmount)).toBe(27);
  });

  it("isolamento: outro revendedor não usa o expositor deste ponto", async () => {
    const r = await createResellerSale(tenantId, otherResellerId, sale([{ productId: cabo, quantity: 1 }]));
    expect(r.ok).toBe(false);
    expect(await qty(cabo, otherDisplayId)).toBe(5);
  });
});

describe("Etapa 2 — descontos e brindes no PDV", () => {
  const PIN = "4321";
  const pendingTransfer = async () =>
    Number(
      (
        await prisma.resellerSale.aggregate({
          where: { tenantId, resellerId, status: "COMPLETED", settlementId: null },
          _sum: { transferTotal: true },
        })
      )._sum.transferTotal ?? 0
    );

  beforeAll(async () => {
    await prisma.reseller.update({ where: { id: resellerId }, data: { portalPinHash: await bcrypt.hash(PIN, 4) } });
  });

  it("desconto em R$ no item, dentro do ganho: sem PIN, repasse cheio", async () => {
    const r = await createResellerSale(
      tenantId,
      resellerId,
      sale([{ productId: cabo, quantity: 2, discount: { type: "AMOUNT", value: 4 } }])
    );
    if (!r.ok) throw new Error(r.error);
    const s = await prisma.resellerSale.findUniqueOrThrow({ where: { id: r.data.id }, include: { items: true } });
    expect(Number(s.subtotal)).toBe(40);
    expect(Number(s.discountTotal)).toBe(4);
    expect(Number(s.total)).toBe(36);
    expect(Number(s.transferTotal)).toBe(18);
    expect(s.belowTransfer).toBe(false);
    expect(Number(s.items[0].listPrice)).toBe(20);
    expect(Number(s.items[0].discount)).toBe(4);
    expect(Number(s.items[0].unitPrice)).toBe(18);
    expect(r.data.discountTotal).toBe(4);
  });

  it("desconto em % no total é rateado entre os itens e não mexe no repasse", async () => {
    const r = await createResellerSale(
      tenantId,
      resellerId,
      sale(
        [
          { productId: cabo, quantity: 1 },
          { productId: fone, quantity: 1 },
        ],
        { saleDiscount: { type: "PERCENT", value: 10 } }
      )
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.data.total).toBe(54);
    const s = await prisma.resellerSale.findUniqueOrThrow({ where: { id: r.data.id }, include: { items: true } });
    expect(Number(s.transferTotal)).toBe(34);
    const sum = s.items.reduce((acc, i) => acc + i.quantity * Number(i.unitPrice), 0);
    expect(Math.round(sum * 100) / 100).toBe(54);
  });

  it("abaixo do repasse: sem PIN e com PIN errado recusa; com PIN grava uma vez, ganho negativo", async () => {
    const before = await qty(cabo);
    const input = sale([{ productId: cabo, quantity: 1, discount: { type: "AMOUNT", value: 15 } }]);
    const r = await createResellerSale(tenantId, resellerId, input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect("pinRequired" in r && r.pinRequired).toBe(true);
    expect("loss" in r && r.loss).toBe(4);
    expect(await qty(cabo)).toBe(before);
    expect(await prisma.resellerSale.count({ where: { resellerId, clientRequestId: input.clientRequestId } })).toBe(0);

    const wrong = await createResellerSale(tenantId, resellerId, { ...input, pin: "0000" });
    expect(wrong.ok).toBe(false);
    expect(await qty(cabo)).toBe(before);

    const ok = await createResellerSale(tenantId, resellerId, { ...input, pin: PIN });
    if (!ok.ok) throw new Error(ok.error);
    const s = await prisma.resellerSale.findUniqueOrThrow({ where: { id: ok.data.id } });
    expect(Number(s.total)).toBe(5);
    expect(Number(s.transferTotal)).toBe(9);
    expect(s.belowTransfer).toBe(true);
    expect(s.pinAuthorized).toBe(true);
    expect(await qty(cabo)).toBe(before - 1);
    const movement = await prisma.displayMovement.findFirstOrThrow({ where: { resellerSaleId: s.id } });
    expect(Number(movement.commissionAmount)).toBe(-4);

    // Reenvio do mesmo pedido não grava outra venda.
    const again = await createResellerSale(tenantId, resellerId, { ...input, pin: PIN });
    expect(again.ok && again.data.id).toBe(s.id);
  });

  it("brinde (R$ 0,00) com PIN: total zero, repasse inteiro devido", async () => {
    const r = await createResellerSale(
      tenantId,
      resellerId,
      sale([{ productId: fone, quantity: 1, discount: { type: "PERCENT", value: 100 } }], { pin: PIN })
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.data.total).toBe(0);
    const s = await prisma.resellerSale.findUniqueOrThrow({ where: { id: r.data.id } });
    expect(Number(s.transferTotal)).toBe(25);
    expect(s.belowTransfer).toBe(true);
  });

  it("editar venda para abaixo do repasse só com PIN", async () => {
    const r = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }]));
    if (!r.ok) throw new Error(r.error);
    const item = await prisma.resellerSaleItem.findFirstOrThrow({ where: { saleId: r.data.id } });
    const edit = { paymentMethod: "PIX" as const, prices: [{ itemId: item.id, unitPrice: 2 }] };

    const noPin = await editResellerSale(tenantId, resellerId, r.data.id, edit);
    expect(noPin.ok).toBe(false);
    if (!noPin.ok) {
      expect(noPin.pinRequired).toBe(true);
      expect(noPin.loss).toBe(7);
    }
    expect(Number((await prisma.resellerSaleItem.findUniqueOrThrow({ where: { id: item.id } })).unitPrice)).toBe(20);

    const withPin = await editResellerSale(tenantId, resellerId, r.data.id, { ...edit, pin: PIN });
    if (!withPin.ok) throw new Error(withPin.error);
    expect(withPin.data.loss).toBe(7);
    const s = await prisma.resellerSale.findUniqueOrThrow({ where: { id: r.data.id }, include: { items: true } });
    expect(Number(s.total)).toBe(2);
    expect(Number(s.subtotal)).toBe(20);
    expect(Number(s.discountTotal)).toBe(18);
    expect(Number(s.transferTotal)).toBe(9);
    expect(s.belowTransfer).toBe(true);
    expect(Number(s.items[0].discount)).toBe(18);
  });

  it("acerto cobra o repasse cheio das vendas com desconto e brinde", async () => {
    // 18 (desconto no item) + 34 (desconto no total) + 9 (abaixo do repasse) + 25 (brinde) + 9 (editada)
    expect(await pendingTransfer()).toBe(95);
    const s = await settleDisplay(actor, displayId, {
      counts: [
        { productId: cabo, remaining: await qty(cabo) },
        { productId: fone, remaining: await qty(fone) },
      ],
      paymentMethod: "PIX",
    });
    if (!s.ok) throw new Error(s.error);
    const settlement = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: s.data.settlementId } });
    expect(Number(settlement.netAmount)).toBe(95);
    expect(await pendingTransfer()).toBe(0);
  });
});
