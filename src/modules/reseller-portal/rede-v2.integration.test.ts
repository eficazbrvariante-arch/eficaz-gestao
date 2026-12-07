/**
 * Rede de Expositores v2 — testes das melhorias (movimento na hora da venda,
 * descontos/brindes, clientes, perdas, financeiro, reposição). Banco
 * `dev-local`, fixture própria, apagada ao final.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  getDisplayIndicators,
  getNetworkMapPoints,
  getResellerFinancialPosition,
  getRestockSuggestions,
  loadDisplay,
  receiveSettlement,
  settleDisplay,
} from "@/modules/displays/display-service";
import { createRestockRequest } from "./portal-service";
import bcrypt from "bcryptjs";
import { cancelResellerSale, createResellerSale, editResellerSale } from "./pdv-service";
import {
  createResellerCustomer,
  deleteResellerCustomer,
  findCustomerByPhone,
  getResellerCustomer,
  listResellerCustomers,
  todayDayMonth,
} from "./customer-service";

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
    // 2 vendidos no PDV (repasse 2 × 9) + 1 sem registro pelo preço de venda (20) = 38; a cancelada não entra.
    expect(settlement.itemsSold).toBe(3);
    expect(Number(settlement.netAmount)).toBe(38);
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

describe("Etapa 3 — clientes do representante", () => {
  const base = {
    name: "Maria Cliente",
    phone: "(11) 98765-4321",
    acceptsWhatsapp: true,
    acceptsPromotions: false,
    consent: true as const,
  };

  it("cadastro exige consentimento e telefone válido; telefone repetido devolve o mesmo cliente", async () => {
    const noConsent = await createResellerCustomer(tenantId, resellerId, { ...base, consent: false as unknown as true });
    expect(noConsent.ok).toBe(false);
    const badPhone = await createResellerCustomer(tenantId, resellerId, { ...base, phone: "1234" });
    expect(badPhone.ok).toBe(false);
    const badBirthday = await createResellerCustomer(tenantId, resellerId, { ...base, birthDay: 31, birthMonth: 2 });
    expect(badBirthday.ok).toBe(false);

    const first = await createResellerCustomer(tenantId, resellerId, { ...base, instagram: "@maria" });
    if (!first.ok) throw new Error(first.error);
    expect(first.data.created).toBe(true);
    const saved = await prisma.resellerCustomer.findUniqueOrThrow({ where: { id: first.data.id } });
    expect(saved.phone).toBe("11987654321");
    expect(saved.instagram).toBe("maria");
    expect(saved.consentAt).not.toBeNull();
    expect(saved.consentText).toBeTruthy();

    const again = await createResellerCustomer(tenantId, resellerId, { ...base, phone: "+55 11 98765-4321" });
    expect(again.ok && again.data).toMatchObject({ id: first.data.id, created: false });
  });

  it("isolamento: outro representante não acha nem usa o cliente; pode ter o mesmo telefone como cliente próprio", async () => {
    const mine = await findCustomerByPhone(tenantId, resellerId, "11987654321");
    expect(mine?.name).toBe("Maria Cliente");
    expect(await findCustomerByPhone(tenantId, otherResellerId, "11987654321")).toBeNull();

    const theirs = await createResellerCustomer(tenantId, otherResellerId, { ...base, name: "Maria no B" });
    if (!theirs.ok) throw new Error(theirs.error);
    expect(theirs.data.id).not.toBe(mine!.id);

    // Venda do Ponto A com cliente do Ponto B: recusada.
    const r = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { customerId: theirs.data.id }));
    expect(r.ok).toBe(false);
    expect(await getResellerCustomer(tenantId, resellerId, theirs.data.id)).toBeNull();
    expect((await deleteResellerCustomer(tenantId, resellerId, theirs.data.id)).ok).toBe(false);
  });

  it("venda ligada ao cliente: ficha com total, frequência e última compra; ranking ordena pelo total", async () => {
    const maria = (await findCustomerByPhone(tenantId, resellerId, "11987654321"))!;
    const joao = await createResellerCustomer(tenantId, resellerId, { ...base, name: "João", phone: "11911112222" });
    if (!joao.ok) throw new Error(joao.error);

    const s1 = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { customerId: maria.id }));
    const s2 = await createResellerSale(tenantId, resellerId, sale([{ productId: fone, quantity: 1 }], { customerId: maria.id }));
    const s3 = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { customerId: joao.data.id }));
    if (!s1.ok || !s2.ok || !s3.ok) throw new Error("venda não gravou");
    expect(s1.data.customerFirstName).toBe("Maria");
    // Simula a primeira compra da Maria 10 dias antes.
    await prisma.resellerSale.update({
      where: { id: s1.data.id },
      data: { createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) },
    });
    // Venda cancelada não conta.
    const s4 = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { customerId: joao.data.id }));
    if (!s4.ok) throw new Error(s4.error);
    await cancelResellerSale(tenantId, resellerId, s4.data.id, "teste");

    const detail = await getResellerCustomer(tenantId, resellerId, maria.id);
    expect(detail?.purchases).toBe(2);
    expect(detail?.totalSpent).toBe(60);
    expect(detail?.averageTicket).toBe(30);

    const ranking = await listResellerCustomers(tenantId, resellerId, "ranking");
    expect(ranking.map((c) => c.name)).toEqual(["Maria Cliente", "João"]);
    expect(ranking[0].everyDays).toBe(10);
    expect(ranking[1]).toMatchObject({ purchases: 1, totalSpent: 20 });
  });

  it("aniversariantes do dia (fuso da loja) e clientes sem comprar há 30/60/90 dias", async () => {
    const { day, month } = todayDayMonth();
    const bday = await createResellerCustomer(tenantId, resellerId, {
      ...base,
      name: "Aniversariante",
      phone: "11933334444",
      birthDay: day,
      birthMonth: month,
    });
    if (!bday.ok) throw new Error(bday.error);
    const birthdays = await listResellerCustomers(tenantId, resellerId, "aniversariantes");
    expect(birthdays.map((c) => c.name)).toEqual(["Aniversariante"]);

    const old = await createResellerCustomer(tenantId, resellerId, { ...base, name: "Sumido", phone: "11955556666" });
    if (!old.ok) throw new Error(old.error);
    const s = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { customerId: old.data.id }));
    if (!s.ok) throw new Error(s.error);
    await prisma.resellerSale.update({
      where: { id: s.data.id },
      data: { createdAt: new Date(Date.now() - 65 * 24 * 60 * 60 * 1000) },
    });

    const names = async (f: "inativos30" | "inativos60" | "inativos90") =>
      (await listResellerCustomers(tenantId, resellerId, f)).map((c) => c.name);
    expect(await names("inativos30")).toEqual(["Sumido"]);
    expect(await names("inativos60")).toEqual(["Sumido"]);
    expect(await names("inativos90")).toEqual([]);
  });

  it("exclusão a pedido do cliente apaga os dados e mantém as vendas sem o vínculo", async () => {
    const maria = (await findCustomerByPhone(tenantId, resellerId, "11987654321"))!;
    const salesBefore = await prisma.resellerSale.count({ where: { customerId: maria.id } });
    expect(salesBefore).toBe(2);
    const d = await deleteResellerCustomer(tenantId, resellerId, maria.id);
    expect(d.ok).toBe(true);
    expect(await prisma.resellerCustomer.findUnique({ where: { id: maria.id } })).toBeNull();
    expect(await prisma.resellerSale.count({ where: { customerId: maria.id } })).toBe(0);
    expect(await prisma.resellerSale.count({ where: { resellerId, customerId: null } })).toBeGreaterThan(0);
  });
});

describe("Etapa 4 — conferência e perdas", () => {
  const PHOTO = "https://abc123.public.blob.vercel-storage.com/ocorrencia-xyz.jpg";

  it("recusa: perda sem motivo, explicar mais do que faltou, produto sem falta e foto de fora", async () => {
    const cabos = await qty(cabo);
    const fones = await qty(fone);
    const occurrencesBefore = await prisma.displayOccurrence.count({ where: { displayId } });
    const counts = [{ productId: cabo, remaining: cabos - 2 }];
    const tries = [
      [{ productId: cabo, type: "LOST" as const, quantity: 1, chargeReseller: true }],
      [{ productId: cabo, type: "THEFT" as const, quantity: 3, reason: "furto na loja" }],
      [{ productId: fone, type: "DAMAGED" as const, quantity: 1, reason: "caiu" }],
      [{ productId: cabo, type: "DAMAGED" as const, quantity: 1, reason: "caiu", photos: ["https://exemplo.com/x.jpg"] }],
    ];
    for (const occurrences of tries) {
      const r = await settleDisplay(actor, displayId, { counts, occurrences });
      expect(r.ok).toBe(false);
    }
    expect(await qty(cabo)).toBe(cabos);
    expect(await qty(fone)).toBe(fones);
    expect(await prisma.displayOccurrence.count({ where: { displayId } })).toBe(occurrencesBefore);
  });

  it("acerto com ocorrências: cobra venda não registrada pelo preço, perda cobrada pelo repasse, absorvida pelo custo e devolução ao estoque", async () => {
    const cabos = await qty(cabo);
    const stockBefore = (await prisma.product.findUniqueOrThrow({ where: { id: cabo } })).stockQty;
    const pending = await prisma.resellerSale.aggregate({
      where: { displayId, status: "COMPLETED", settlementId: null },
      _sum: { transferTotal: true, total: true },
    });
    const pdvTransfer = Number(pending._sum.transferTotal ?? 0);
    const pdvTotal = Number(pending._sum.total ?? 0);

    const r = await settleDisplay(actor, displayId, {
      counts: [{ productId: cabo, remaining: cabos - 4 }],
      occurrences: [
        { productId: cabo, type: "LOST", quantity: 1, chargeReseller: true, reason: "não achou no ponto" },
        {
          productId: cabo,
          type: "THEFT",
          quantity: 1,
          chargeReseller: false,
          reason: "furto registrado em BO",
          responsible: "Gerente do ponto",
          photos: [PHOTO],
        },
        { productId: cabo, type: "RETURNED", quantity: 1 },
      ],
      paymentMethod: "PIX",
    });
    if (!r.ok) throw new Error(r.error);

    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: r.data.settlementId } });
    // 1 un. sem explicação = venda não registrada (R$ 20); extravio cobrado = repasse (R$ 9).
    expect(Number(s.netAmount)).toBe(Math.round((pdvTransfer + 20 + 9) * 100) / 100);
    expect(Number(s.grossAmount)).toBe(Math.round((pdvTotal + 20) * 100) / 100);
    expect(Number(s.lossesCharged)).toBe(9);
    expect(Number(s.lossesAbsorbed)).toBe(6); // furto absorvido pelo custo
    expect(s.returnedItems).toBe(1);
    expect(s.unregisteredItems).toBe(1);

    expect(await qty(cabo)).toBe(cabos - 4);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: cabo } })).stockQty).toBe(stockBefore + 1);

    const occurrences = await prisma.displayOccurrence.findMany({ where: { settlementId: s.id } });
    expect(occurrences.map((o) => o.type).sort()).toEqual(["LOST", "RETURNED", "THEFT", "UNREGISTERED_SALE"]);
    const theft = occurrences.find((o) => o.type === "THEFT")!;
    expect(theft).toMatchObject({ chargedToReseller: false, responsible: "Gerente do ponto", photos: [PHOTO], userId: actor.id });
    expect(Number(theft.chargedAmount)).toBe(0);
    const lost = occurrences.find((o) => o.type === "LOST")!;
    expect(Number(lost.chargedAmount)).toBe(9);

    const movements = await prisma.displayMovement.findMany({ where: { settlementId: s.id, productId: cabo } });
    expect(movements.filter((m) => m.type === "LOSS").map((m) => m.quantity)).toEqual([1, 1]);
    expect(movements.filter((m) => m.type === "RETURN").map((m) => m.quantity)).toEqual([1]);
    const unregistered = movements.find((m) => m.type === "SOLD" && m.resellerSaleId === null)!;
    expect(Number(unregistered.transferPrice)).toBe(20);
    expect(Number(unregistered.commissionAmount)).toBe(0);
  });
});

describe("Etapa 5 — controle financeiro", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const position = () => getResellerFinancialPosition(tenantId, otherResellerId);

  it("posição financeira sem dupla contagem: venda sai da consignação e vira repasse em aberto", async () => {
    const before = await position();
    expect(before.consigned).toBe(50); // 5 cabos × repasse 10
    expect(before.openTransfer).toBe(0);

    const r = await createResellerSale(
      tenantId,
      otherResellerId,
      sale([{ productId: cabo, quantity: 1 }], { displayId: otherDisplayId })
    );
    if (!r.ok) throw new Error(r.error);
    const after = await position();
    expect(after.consigned).toBe(40);
    expect(after.openTransfer).toBe(10);
    expect(after.exposure).toBe(before.exposure); // mesmo dinheiro, outro lugar
  });

  it("acerto ganha vencimento pelo prazo do revendedor e sai do repasse em aberto", async () => {
    const before = await position();
    const s = await settleDisplay(actor, otherDisplayId, { counts: [] });
    if (!s.ok) throw new Error(s.error);
    const settlement = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: s.data.settlementId } });
    const days = Math.round((settlement.dueDate!.getTime() - settlement.createdAt.getTime()) / DAY);
    expect(days).toBe(7);
    const after = await position();
    expect(after.openTransfer).toBe(0);
    expect(after.pendingSettlements).toBe(10);
    expect(after.exposure).toBe(before.exposure);
  });

  it("pagamento em parcelas: quita só quando completa; não aceita passar do saldo", async () => {
    const settlement = await prisma.displaySettlement.findFirstOrThrow({
      where: { resellerId: otherResellerId, paidAt: null },
    });
    const first = await receiveSettlement(actor, settlement.id, "PIX", { amount: 4 });
    if (!first.ok) throw new Error(first.error);
    expect(first.data).toMatchObject({ settled: false, remaining: 6 });
    expect((await position()).pendingSettlements).toBe(6);

    const tooMuch = await receiveSettlement(actor, settlement.id, "PIX", { amount: 7 });
    expect(tooMuch.ok).toBe(false);

    const rest = await receiveSettlement(actor, settlement.id, "DEBIT");
    if (!rest.ok) throw new Error(rest.error);
    expect(rest.data.settled).toBe(true);
    const paid = await prisma.displaySettlement.findUniqueOrThrow({
      where: { id: settlement.id },
      include: { payments: true },
    });
    expect(Number(paid.paidAmount)).toBe(10);
    expect(paid.paidAt).not.toBeNull();
    expect(paid.payments.map((p) => Number(p.amount)).sort()).toEqual([4, 6]);
    expect((await position()).pendingSettlements).toBe(0);
    expect((await receiveSettlement(actor, settlement.id, "PIX")).ok).toBe(false);
  });

  it("bloqueio por acerto vencido: portal recusa reposição; carga só com liberação do Admin", async () => {
    const r = await createResellerSale(
      tenantId,
      otherResellerId,
      sale([{ productId: cabo, quantity: 1 }], { displayId: otherDisplayId })
    );
    if (!r.ok) throw new Error(r.error);
    const s = await settleDisplay(actor, otherDisplayId, { counts: [] });
    if (!s.ok) throw new Error(s.error);
    await prisma.displaySettlement.update({
      where: { id: s.data.settlementId },
      data: { dueDate: new Date(Date.now() - 2 * DAY) },
    });

    // Sem a opção ligada, nada bloqueia.
    expect((await position()).restockBlockedReason).toBeNull();
    await prisma.reseller.update({ where: { id: otherResellerId }, data: { blockRestockWhenOverdue: true } });
    const p = await position();
    expect(p.overdue).toBe(true);
    expect(p.restockBlockedReason).toContain("vencido");

    const request = await createRestockRequest(tenantId, otherResellerId, { items: [{ productId: cabo, quantity: 1 }] });
    expect(request.ok).toBe(false);

    const load = { productId: cabo, quantity: 1, unitPrice: 22, transferPrice: 10 };
    expect((await loadDisplay(actor, otherDisplayId, load)).ok).toBe(false);
    expect((await loadDisplay(actor, otherDisplayId, { ...load, overrideBlock: true })).ok).toBe(false);
    const allowed = await loadDisplay(actor, otherDisplayId, { ...load, overrideBlock: true }, { canOverrideBlock: true });
    if (!allowed.ok) throw new Error(allowed.error);
    expect(allowed.data.overridden).toContain("vencido");
  });

  it("bloqueio por limite de crédito", async () => {
    await prisma.reseller.update({
      where: { id: otherResellerId },
      data: { blockRestockWhenOverdue: false, blockRestockWhenOverLimit: true, creditLimit: 20 },
    });
    const p = await position();
    expect(p.overLimit).toBe(true);
    expect(p.restockBlockedReason).toContain("limite");
    await prisma.reseller.update({ where: { id: otherResellerId }, data: { creditLimit: 100_000 } });
    expect((await position()).restockBlockedReason).toBeNull();
  });
});

describe("Etapa 6 — reposição inteligente", () => {
  let capinha: string;

  beforeAll(async () => {
    capinha = (
      await prisma.product.create({ data: { tenantId, name: "Capinha QA", salePrice: 30, costPrice: 8, stockQty: 10 } })
    ).id;
    await prisma.displayItem.create({
      data: { tenantId, displayId, productId: capinha, quantity: 1, unitPrice: 30, transferPrice: 18, minQuantity: 4 },
    });
  });

  it("sugere pelo mínimo e pelo giro, descontando o que já foi pedido", async () => {
    const r = await createResellerSale(tenantId, resellerId, sale([{ productId: capinha, quantity: 1 }]));
    if (!r.ok) throw new Error(r.error);
    const suggestion = (await getRestockSuggestions(tenantId, displayId)).find((s) => s.productId === capinha);
    expect(suggestion).toMatchObject({ onDisplay: 0, soldInWindow: 1, target: 4, suggested: 4 });

    const request = await createRestockRequest(tenantId, resellerId, {
      displayId,
      items: [{ productId: capinha, quantity: 4 }],
    });
    if (!request.ok) throw new Error(request.error);
    // Já pedido: some da sugestão para não pedir em dobro.
    expect((await getRestockSuggestions(tenantId, displayId)).find((s) => s.productId === capinha)).toBeUndefined();
  });

  it("carga do pedido: parcial → atendido, com o movimento ligado ao pedido", async () => {
    const request = await prisma.restockRequest.findFirstOrThrow({
      where: { tenantId, resellerId, status: "OPEN", items: { some: { productId: capinha } } },
    });
    const load = { productId: capinha, unitPrice: 30, transferPrice: 18, restockRequestId: request.id };

    // Pedido de um ponto não serve para carga em outro.
    expect((await loadDisplay(actor, otherDisplayId, { ...load, quantity: 1 })).ok).toBe(false);

    const first = await loadDisplay(actor, displayId, { ...load, quantity: 3 });
    if (!first.ok) throw new Error(first.error);
    expect(first.data.fulfilled).toMatchObject({ requestId: request.id, status: "PARTIAL" });
    const partial = await prisma.restockRequest.findUniqueOrThrow({ where: { id: request.id }, include: { items: true } });
    expect(partial.status).toBe("PARTIAL");
    expect(partial.items[0].fulfilledQuantity).toBe(3);
    expect(partial.handledAt).toBeNull();

    const second = await loadDisplay(actor, displayId, { ...load, quantity: 2 });
    if (!second.ok) throw new Error(second.error);
    const done = await prisma.restockRequest.findUniqueOrThrow({ where: { id: request.id }, include: { items: true } });
    expect(done.status).toBe("DONE");
    expect(done.items[0].fulfilledQuantity).toBe(4); // não passa do pedido
    expect(done.handledById).toBe(actor.id);

    const movements = await prisma.displayMovement.findMany({ where: { restockRequestId: request.id } });
    expect(movements.map((m) => m.quantity).sort()).toEqual([2, 3]);
    expect(await qty(capinha)).toBe(5);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: capinha } })).stockQty).toBe(5);

    // Pedido encerrado não aceita mais carga.
    expect((await loadDisplay(actor, displayId, { ...load, quantity: 1 })).ok).toBe(false);
  });
});

describe("Etapa 7 — indicadores gerenciais", () => {
  it("bate com os movimentos do período e inclui o custo dos expositores", async () => {
    await prisma.display.update({ where: { id: displayId }, data: { acquisitionCost: 300 } });
    const start = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const end = new Date(Date.now() + 60 * 1000);
    const r = await getDisplayIndicators(tenantId, start, end);

    const moves = await prisma.displayMovement.findMany({
      where: { tenantId, type: { in: ["SOLD", "SALE_CANCEL"] } },
    });
    const revenue = moves.reduce((acc, m) => acc + (m.type === "SOLD" ? 1 : -1) * m.quantity * Number(m.unitPrice), 0);
    expect(r.revenue).toBeCloseTo(revenue, 2);
    expect(r.grossProfit).toBeCloseTo(r.transfer - r.cogs, 2);
    expect(r.estimatedUnits).toBe(0); // tudo gravado com custo desde a Etapa 1
    expect(r.displaysCost).toBe(300);
    expect(r.displaysCostInPeriod).toBe(300); // expositor da fixture foi criado agora
    expect(r.displays.map((d) => d.code)).toContain("EXP-001");
    expect(r.lossesByType.some((l) => l.type === "THEFT" && l.absorbedCost > 0)).toBe(true);
  });
});

describe("Etapa 8 — mapa da rede", () => {
  it("cores por situação: vencido em vermelho, negociação em azul; visita recente conta", async () => {
    await prisma.reseller.create({
      data: { tenantId, name: "Ponto em negociação", status: "NEGOTIATING", latitude: -22.9, longitude: -47.06 },
    });
    await prisma.reseller.update({ where: { id: resellerId }, data: { latitude: -22.91, longitude: -47.05 } });
    const points = await getNetworkMapPoints(tenantId);

    const b = points.find((p) => p.id === otherResellerId)!;
    expect(b.color).toBe("red");
    expect(b.reasons).toContain("acerto vencido");
    expect(b.pendingTransfer).toBeGreaterThan(0);

    expect(points.find((p) => p.name === "Ponto em negociação")!.color).toBe("blue");

    const a = points.find((p) => p.id === resellerId)!;
    expect(a).toMatchObject({ latitude: -22.91, longitude: -47.05, daysSinceVisit: 0 });
    expect(a.displays.map((d) => d.code)).toEqual(["EXP-001"]);
    expect(a.salesCount30d).toBeGreaterThan(0);
    expect(a.stockUnits).toBeGreaterThan(0);
  });
});
