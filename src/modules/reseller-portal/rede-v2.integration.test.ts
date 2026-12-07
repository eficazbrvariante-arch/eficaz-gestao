/**
 * Rede de Expositores v2 — testes das melhorias (movimento na hora da venda,
 * descontos/brindes, clientes, perdas, financeiro, reposição). Banco
 * `dev-local`, fixture própria, apagada ao final.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { settleDisplay } from "@/modules/displays/display-service";
import { cancelResellerSale, createResellerSale } from "./pdv-service";

const SUBDOMAIN = "qa-rede-v2-test";

let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let resellerId: string;
let otherResellerId: string;
let displayId: string;
let otherDisplayId: string;
let cabo: string;
let fone: string;

const sale = (items: { productId: string; quantity: number }[], extra: Record<string, unknown> = {}) => ({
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
