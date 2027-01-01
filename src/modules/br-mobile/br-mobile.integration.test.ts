/**
 * BR Mobile, Etapa 1: cadastro com mochila, envio, confirmação, problema,
 * cancelamento, limite e separação dos Expositores. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { getDisplayCashOverview } from "@/modules/displays/display-cash-service";
import { getDisplayIndicators, getDisplaySalesPeriods, getDisplaysOverview, loadDisplay, returnFromDisplay, settleDisplay } from "@/modules/displays/display-service";
import { createMobileReseller, getBackpack, getMobileLimit, listMobileResellers, listRestockProducts, listShippableProducts, setCatalogCategories, updateMobileReseller } from "./mobile-service";
import { createResellerCustomer, findCustomerByPhone, getResellerCustomer, listResellerCustomers, setSaleCustomer } from "@/modules/reseller-portal/customer-service";
import { cancelResellerSale, createCashClosing } from "@/modules/reseller-portal/pdv-service";
import { listStoreCashClosings } from "@/modules/reseller-portal/closing-review";
import { cancelMobileRestock, getMobileActivity, getMobileEarnings, getOpenBalance, listMobileRestocks, requestMobileRestock, sellFromBackpack } from "./mobile-sales-service";
import { cancelShipment, confirmShipment, reportShipmentProblem, sendShipment } from "./shipment-service";

const SUBDOMAIN = "qa-br-mobile-test";
let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let a: string;
let b: string;
let cable: string;
let film: string;
let request = 0;

const person = (document: string, name = "Motoboy de Teste") => ({
  name, document, phone: "11987654321", addressCity: "São Paulo", mobileCategory: "MOTOBOY", status: "ACTIVE", creditLimit: 100,
  mobilePayments: ["PIX", "CASH", "DEBIT", "CREDIT"],
});
const send = (quantity: number, resellerId = a, productId = cable, clientRequestId = `envio-${++request}-teste`) =>
  sendShipment(actor, resellerId, { clientRequestId, items: [{ productId, quantity, unitPrice: 20, transferPrice: 9 }] });
const stock = async () => (await prisma.product.findUniqueOrThrow({ where: { id: cable } })).stockQty;
const inBackpack = async (id = a) => (await getBackpack(tenantId, id)).reduce((acc, i) => acc + i.quantity, 0);
async function sentId(quantity: number) {
  const result = await send(quantity);
  if (!result.ok) throw new Error(result.error);
  return result.data.id;
}

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (await prisma.tenant.create({ data: { name: "QA Mobile", subdomain: SUBDOMAIN, email: `a@${SUBDOMAIN}.qa.test` } })).id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `b@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };
  const parent = await prisma.category.create({ data: { tenantId, name: "Cabos" } });
  const child = await prisma.category.create({ data: { tenantId, name: "Tipo C", parentId: parent.id } });
  const other = await prisma.category.create({ data: { tenantId, name: "Películas" } });
  expect(await setCatalogCategories(tenantId, [parent.id])).toBe(1);
  cable = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 25, costPrice: 4, categoryId: child.id } })).id;
  film = (await prisma.product.create({ data: { tenantId, name: "Película QA", salePrice: 30, stockQty: 9, categoryId: other.id } })).id;
  const [first, second] = await Promise.all([
    createMobileReseller(tenantId, person("52998224725")),
    createMobileReseller(tenantId, person("11144477735", "Outro Motoboy")),
  ]);
  if (!first.ok || !second.ok) throw new Error("cadastro falhou");
  expect([first.data.code, second.data.code].sort()).toEqual(["MB-001", "MB-002"]);
  a = first.data.id;
  b = second.data.id;
});
beforeEach(async () => {
  await prisma.resellerSale.deleteMany({ where: { tenantId } });
  await prisma.resellerCashClosing.deleteMany({ where: { tenantId } });
  await prisma.restockRequest.deleteMany({ where: { tenantId } });
  await prisma.mobileShipment.deleteMany({ where: { tenantId } });
  await prisma.displayItem.deleteMany({ where: { tenantId } });
  await prisma.product.update({ where: { id: cable }, data: { stockQty: 10 } });
});
afterAll(async () => {
  await prisma.stockMovement.deleteMany({ where: { tenantId } });
  await prisma.tenant.delete({ where: { id: tenantId } });
});

describe("cadastro e catálogo", () => {
  it("guarda a moto, e apagar os campos limpa o cadastro", async () => {
    const moto = () => prisma.reseller.findUniqueOrThrow({ where: { id: a }, select: { motoModel: true, motoColor: true, motoPlate: true } });
    const save = (over: object) => updateMobileReseller(tenantId, a, { ...person("52998224725"), ...over });
    expect((await save({ motoModel: "Honda CG 160", motoColor: "Preta", motoPlate: "abc-1d23" })).ok).toBe(true);
    expect(await moto()).toEqual({ motoModel: "Honda CG 160", motoColor: "Preta", motoPlate: "ABC1D23" });
    expect((await save({ motoModel: "", motoColor: "", motoPlate: "" })).ok).toBe(true);
    expect(await moto()).toEqual({ motoModel: null, motoColor: null, motoPlate: null });
  });
  it("recusa CPF repetido, na criação e na edição", async () => {
    expect(await createMobileReseller(tenantId, person("52998224725"))).toMatchObject({ ok: false });
    expect(await updateMobileReseller(tenantId, b, person("52998224725"))).toMatchObject({ ok: false });
    expect(await updateMobileReseller("outra-empresa", a, person("52998224725"))).toMatchObject({ ok: false });
  });
  it("a loja envia qualquer produto ativo; o motoboy só pede os das categorias marcadas", async () => {
    const create = (data: object) => prisma.product.create({ data: { tenantId, name: "QA", salePrice: 5, ...data } });
    const loose = await create({ name: "A Sem categoria", stockQty: 2 });
    const off = await create({ name: "B Inativo", stockQty: 2, active: false });
    expect((await listShippableProducts(tenantId, a)).map((p) => p.id)).toEqual([loose.id, cable, film]);
    expect((await listRestockProducts(tenantId)).map((p) => p.id)).toEqual([cable]);
    expect(await send(1, a, film)).toMatchObject({ ok: true });
    expect(await send(1, a, loose.id)).toMatchObject({ ok: true });
    expect(await send(1, a, off.id)).toMatchObject({ ok: false });
    expect(await requestMobileRestock(tenantId, a, { items: [{ productId: film, quantity: 1 }] })).toMatchObject({ ok: false });
    await prisma.mobileShipment.deleteMany({ where: { tenantId } });
    await prisma.stockMovement.deleteMany({ where: { tenantId, productId: { in: [loose.id, off.id] } } });
    await prisma.product.deleteMany({ where: { id: { in: [loose.id, off.id] } } });
    await prisma.product.update({ where: { id: film }, data: { stockQty: 9 } });
  });
});

describe("envio", () => {
  it("baixa a loja no envio e só entra na mochila na confirmação", async () => {
    const id = await sentId(3);
    expect([await stock(), await inBackpack()]).toEqual([7, 0]);
    expect((await listMobileResellers(tenantId)).find((r) => r.id === a)?.transit).toEqual({ units: 3, value: 60 });
    expect(await confirmShipment(tenantId, a, id)).toEqual({ ok: true, data: { units: 3 } });
    expect([await stock(), await inBackpack()]).toEqual([7, 3]);
    expect((await getBackpack(tenantId, a))[0]).toMatchObject({ price: 20, transfer: 9, gain: 11 });
  });
  it("o mesmo envio repetido, ou confirmado duas vezes juntas, conta uma vez", async () => {
    const [x, y] = await Promise.all([send(2, a, cable, "mesmo-envio"), send(2, a, cable, "mesmo-envio")]);
    if (!x.ok || !y.ok) throw new Error("envio falhou");
    expect(x.data.id).toBe(y.data.id);
    expect(await stock()).toBe(8);
    const results = await Promise.all([confirmShipment(tenantId, a, x.data.id), confirmShipment(tenantId, a, x.data.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await inBackpack()).toBe(2);
  });
  it("um motoboy não confirma nem reclama do envio do outro", async () => {
    const id = await sentId(1);
    expect((await confirmShipment(tenantId, b, id)).ok).toBe(false);
    expect((await reportShipmentProblem(tenantId, b, id, "não é meu")).ok).toBe(false);
    expect(await inBackpack(b)).toBe(0);
  });
  it("problema trava a confirmação, e cancelar devolve à loja uma vez só", async () => {
    const id = await sentId(4);
    expect((await reportShipmentProblem(tenantId, a, id, "faltou um cabo")).ok).toBe(true);
    expect((await confirmShipment(tenantId, a, id)).ok).toBe(false);
    const results = await Promise.all([cancelShipment(actor, id), cancelShipment(actor, id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect([await stock(), await inBackpack()]).toEqual([10, 0]);
  });
  it("confirmar e cancelar ao mesmo tempo: só um vale", async () => {
    const id = await sentId(5);
    const [ok, canceled] = await Promise.all([confirmShipment(tenantId, a, id), cancelShipment(actor, id)]);
    expect(Number(ok.ok) + Number(canceled.ok)).toBe(1);
    expect((await stock()) + (await inBackpack())).toBe(10);
  });
  it("respeita o estoque e o limite, mesmo com dois envios juntos", async () => {
    expect(await send(11)).toMatchObject({ ok: false });
    // Limite R$ 100,00: cada envio soma R$ 54,00 de repasse.
    await prisma.product.update({ where: { id: cable }, data: { stockQty: 50 } });
    const results = await Promise.all([send(6), send(6)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await getMobileLimit(tenantId, a)).toMatchObject({ limit: 100, used: 54, inTransit: 54, available: 46 });
    expect(await stock()).toBe(44);
  });
});

describe("venda pelo celular", () => {
  let key = 0;
  const load = async (quantity: number) => {
    expect((await confirmShipment(tenantId, a, await sentId(quantity))).ok).toBe(true);
  };
  const sell = (quantity: number, paymentMethod = "CASH", extra: object = {}, resellerId = a) =>
    sellFromBackpack(tenantId, resellerId, {
      clientRequestId: `venda-${++key}-teste`, paymentMethod, expectedTotal: quantity * 20, items: [{ productId: cable, quantity }], ...extra,
    });

  it("baixa a mochila, soma o ganho e faz a conta de dinheiro e maquininha", async () => {
    await load(5);
    expect(await sell(2, "CASH")).toMatchObject({ ok: true, data: { total: 40 } });
    expect((await sell(1, "PIX")).ok).toBe(true);
    expect([await stock(), await inBackpack()]).toEqual([5, 2]);
    expect((await getMobileEarnings(tenantId, a)).today).toEqual({ sales: 2, total: 60, gain: 33 });
    expect(await getOpenBalance(tenantId, a)).toMatchObject({ cash: 40, machine: 20, gain: 33, due: 7 });
    // Limite: 2 un. na mochila (R$ 18,00) + R$ 7,00 a entregar.
    expect(await getMobileLimit(tenantId, a)).toMatchObject({ used: 25, available: 75 });
    expect((await getMobileActivity(tenantId)).today).toEqual({ sales: 2, total: 60 });
  });
  it("venda só no Pix não gasta o limite dele", async () => {
    await load(1);
    expect((await sell(1, "PIX")).ok).toBe(true);
    expect(await getOpenBalance(tenantId, a)).toMatchObject({ due: -11 });
    expect(await getMobileLimit(tenantId, a)).toMatchObject({ used: 0, available: 100 });
  });
  it("a mesma venda enviada duas vezes conta uma, mesmo com a mochila já vazia", async () => {
    await load(1);
    const same = { clientRequestId: "mesma-venda-qa" };
    const [x, y] = await Promise.all([sell(1, "CASH", same), sell(1, "CASH", same)]);
    const z = await sell(1, "CASH", same);
    if (!x.ok || !y.ok || !z.ok) throw new Error("venda falhou");
    expect(new Set([x.data.id, y.data.id, z.data.id]).size).toBe(1);
    expect(await inBackpack()).toBe(0);
  });
  it("não vende mais do que tem, nem com duas vendas juntas", async () => {
    await load(3);
    expect(await sell(4)).toMatchObject({ ok: false });
    const results = await Promise.all([sell(2), sell(2)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await inBackpack()).toBe(1);
  });
  it("recusa forma não liberada, total diferente e mercadoria do outro", async () => {
    await load(2);
    expect(await sell(1, "CASH", { expectedTotal: 19 })).toMatchObject({ ok: false });
    expect(await sell(1, "FIADO")).toMatchObject({ ok: false });
    expect((await sell(1, "CASH", {}, b)).ok).toBe(false);
    await prisma.reseller.update({ where: { id: a }, data: { mobilePayments: ["PIX"] } });
    expect(await sell(1, "CASH")).toMatchObject({ ok: false });
    expect((await sell(1, "PIX")).ok).toBe(true);
    await prisma.reseller.update({ where: { id: a }, data: { mobilePayments: ["PIX", "CASH", "DEBIT", "CREDIT"] } });
    expect(await inBackpack()).toBe(1);
  });
  it("cancelar devolve à mochila uma vez; depois de fechar não cancela", async () => {
    await load(2);
    const first = await sell(1);
    const second = await sell(1);
    if (!first.ok || !second.ok) throw new Error("venda falhou");
    expect((await cancelResellerSale(tenantId, b, first.data.id, "")).ok).toBe(false);
    const results = await Promise.all([1, 2].map(() => cancelResellerSale(tenantId, a, first.data.id, "")));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await inBackpack()).toBe(1);
    const closings = await Promise.allSettled([1, 2].map(() => createCashClosing(tenantId, a)));
    expect(closings.filter((r) => r.status === "fulfilled" && r.value.ok)).toHaveLength(1);
    expect((await cancelResellerSale(tenantId, a, second.data.id, "")).ok).toBe(false);
    // Fechar não quita: o dinheiro continua a entregar. E não aparece em Expositores.
    expect(await getOpenBalance(tenantId, a)).toMatchObject({ due: 9 });
    expect(await listStoreCashClosings(tenantId)).toEqual([]);
  });
});

describe("clientes", () => {
  const customer = { name: "Maria da Silva", phone: "(11) 98888-7777", acceptsWhatsapp: true, consent: true as const };
  async function sold(resellerId: string) {
    const sent = await send(2, resellerId);
    if (!sent.ok) throw new Error(sent.error);
    await confirmShipment(tenantId, resellerId, sent.data.id);
    const sale = await sellFromBackpack(tenantId, resellerId, { clientRequestId: `cliente-${++request}`, paymentMethod: "CASH", expectedTotal: 20, items: [{ productId: cable, quantity: 1 }] });
    if (!sale.ok) throw new Error(sale.error);
    return sale.data.id;
  }

  it("cada motoboy tem os seus: o mesmo telefone vira um cliente em cada um, e um não vê o do outro", async () => {
    const [saleA, saleB] = [await sold(a), await sold(b)];
    const [mine, other] = [await createResellerCustomer(tenantId, a, customer), await createResellerCustomer(tenantId, b, { ...customer, name: "Maria do Outro" })];
    if (!mine.ok || !other.ok) throw new Error("cadastro do cliente falhou");
    expect(mine.data.id).not.toBe(other.data.id);

    expect(await setSaleCustomer(tenantId, a, saleA, mine.data.id)).toEqual({ ok: true, data: { firstName: "Maria" } });
    // Cliente do outro, venda do outro e outra loja: nada muda.
    expect((await setSaleCustomer(tenantId, a, saleA, other.data.id)).ok).toBe(false);
    expect((await setSaleCustomer(tenantId, a, saleB, mine.data.id)).ok).toBe(false);
    expect((await setSaleCustomer("outra-loja", a, saleA, null)).ok).toBe(false);
    expect(await getResellerCustomer(tenantId, a, other.data.id)).toBeNull();
    expect(await findCustomerByPhone(tenantId, a, "11988887777")).toEqual({ id: mine.data.id, name: "Maria da Silva" });
    expect((await listResellerCustomers(tenantId, a)).map((c) => [c.name, c.purchases, c.totalSpent])).toEqual([["Maria da Silva", 1, 20]]);
    expect((await listResellerCustomers(tenantId, b)).map((c) => [c.name, c.purchases])).toEqual([["Maria do Outro", 0]]);

    expect(await setSaleCustomer(tenantId, a, saleA, null)).toEqual({ ok: true, data: { firstName: null } });
    expect((await listResellerCustomers(tenantId, a))[0].purchases).toBe(0);
  });

  it("sem a autorização do cliente não cadastra, e venda cancelada não recebe cliente", async () => {
    expect((await createResellerCustomer(tenantId, a, { ...customer, phone: "11977776666", consent: false as never })).ok).toBe(false);
    const sale = await sold(a);
    await cancelResellerSale(tenantId, a, sale, "QA");
    const mine = await findCustomerByPhone(tenantId, a, customer.phone);
    expect((await setSaleCustomer(tenantId, a, sale, mine!.id)).ok).toBe(false);
  });
});

describe("reposição", () => {
  const ask = (productId = cable, resellerId = a) => requestMobileRestock(tenantId, resellerId, { items: [{ productId, quantity: 3 }] });
  const opened = (resellerId = a) => listMobileRestocks(tenantId, resellerId, { onlyOpen: true });

  it("um pedido por vez, só do catálogo; o envio que atende fecha o pedido", async () => {
    expect(await ask(film)).toMatchObject({ ok: false });
    expect((await ask()).ok).toBe(true);
    expect(await ask()).toMatchObject({ ok: false });
    const [request] = await opened();
    expect(request.items).toEqual([{ productId: cable, name: "Cabo QA", quantity: 3 }]);
    expect((await getMobileActivity(tenantId)).requestsFrom).toEqual([a]);
    const line = { productId: cable, quantity: 1, unitPrice: 20, transferPrice: 9 };
    // Envio para outro motoboy não fecha o pedido deste.
    expect((await sendShipment(actor, b, { clientRequestId: "envio-outro-qa", restockRequestId: request.id, items: [line] })).ok).toBe(true);
    expect(await opened()).toHaveLength(1);
    expect((await sendShipment(actor, a, { clientRequestId: "envio-pedido-qa", restockRequestId: request.id, items: [line] })).ok).toBe(true);
    expect(await opened()).toEqual([]);
  });
  it("só o dono cancela o próprio pedido", async () => {
    expect((await ask()).ok).toBe(true);
    const [request] = await opened();
    expect(await cancelMobileRestock(tenantId, b, request.id)).toBe(false);
    expect(await cancelMobileRestock(tenantId, a, request.id)).toBe(true);
    expect(await cancelMobileRestock(tenantId, a, request.id)).toBe(false);
  });
});

describe("separação dos Expositores", () => {
  it("a mochila não aparece nem soma em Expositores, e não aceita carga nem acerto por lá", async () => {
    expect((await confirmShipment(tenantId, a, await sentId(3))).ok).toBe(true);
    const sale = { clientRequestId: "venda-separada-qa", paymentMethod: "CASH", expectedTotal: 20, items: [{ productId: cable, quantity: 1 }] };
    const sold = await sellFromBackpack(tenantId, a, sale);
    if (!sold.ok) throw new Error(sold.error);
    expect((await getDisplaySalesPeriods(tenantId)).size).toBe(0);
    const overview = await getDisplaysOverview(tenantId);
    expect(overview.displays).toEqual([]);
    expect(overview.totals).toMatchObject({ units: 0, retailValue: 0, unsettledPdvSales: 0, unsettledPdvTransfer: 0 });
    expect(overview.resellerCounts).toEqual({});
    const month = monthRange(currentMonthStartISO());
    const indicators = await getDisplayIndicators(tenantId, month.start, month.end);
    expect(indicators.displays).toEqual([]);
    expect(JSON.stringify(indicators)).not.toContain("Cabo QA");
    expect((await cancelResellerSale(tenantId, a, sold.data.id, "")).ok).toBe(true);
    const { id } = await prisma.display.findFirstOrThrow({ where: { resellerId: a } });
    expect((await loadDisplay(actor, id, { productId: cable, quantity: 1, unitPrice: 20, transferPrice: 9 })).ok).toBe(false);
    expect((await settleDisplay(actor, id, { counts: [] })).ok).toBe(false);
    expect((await returnFromDisplay(actor, id, { productId: cable, quantity: 1 })).ok).toBe(true);
    expect([await stock(), await inBackpack()]).toEqual([8, 2]);
  });
  it("lançamento do caixa dos motoboys não entra no caixa dos expositores", async () => {
    await prisma.displayCashEntry.create({
      data: { tenantId, channel: "MOBILE", type: "IN", amount: 50, description: "QA", userId: actor.id, userName: "QA" },
    });
    const cash = await getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()));
    expect([cash.balance, cash.entries.length]).toEqual([0, 0]);
  });
});
