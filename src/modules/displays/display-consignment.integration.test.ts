/**
 * Expositores em consignação: carga (sai do estoque da loja), recolhimento
 * (volta), acerto (vendido = saldo − contagem, cobrado pelo repasse) e
 * recebimento — em dinheiro, entra no Caixa dos Expositores, não no da loja. Banco
 * `dev-local`, fixture própria (mesmo padrão dos demais testes de integração).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { getCashSummary } from "@/modules/cash/cash-service";
import { currentMonthStartISO, monthRange } from "@/lib/format";
import { createDisplayCashEntry, getDisplayCashOverview, hasDisplayCashAccess } from "./display-cash-service";
import {
  getDisplaysOverview,
  listPricedProducts,
  loadDisplay,
  receiveSettlement,
  returnFromDisplay,
  resolveItemTransfers,
  setDefaultResellerPrice,
  setResellerProductPrice,
  settleDisplay,
  suggestNextDisplayCode,
  updateDisplayItemPrice,
  suggestedResellerPrice,
  suggestedTransferPrice,
} from "./display-service";

const SUBDOMAIN = "qa-display-consignment-test";

let tenantId: string;
let actor: { id: string; name: string; tenantId: string };
let displayId: string;
let resellerId: string;
let fone: string;
let cabo: string;

beforeAll(async () => {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) await prisma.tenant.delete({ where: { id: previous.id } });

  const tenant = await prisma.tenant.create({
    data: { name: "QA Expositor", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` },
  });
  tenantId = tenant.id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `admin2@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };

  fone = (await prisma.product.create({ data: { tenantId, name: "Fone QA", salePrice: 19.9, costPrice: 8, stockQty: 10 } })).id;
  cabo = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 24.9, costPrice: 9, stockQty: 3 } })).id;

  const reseller = await prisma.reseller.create({
    data: { tenantId, name: "Mercado QA", status: "ACTIVE" },
  });
  resellerId = reseller.id;
  expect(await suggestNextDisplayCode(tenantId)).toBe("EXP-001");
  displayId = (
    await prisma.display.create({
      data: { tenantId, code: "EXP-001", resellerId: reseller.id, status: "INSTALLED" },
    })
  ).id;
  expect(await suggestNextDisplayCode(tenantId)).toBe("EXP-002");
});

afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
});

async function stockOf(productId: string) {
  return (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQty;
}

describe("Expositores em consignação", () => {
  it("1) carga baixa o estoque da loja e soma no expositor; sem estoque é recusada", async () => {
    expect((await loadDisplay(actor, displayId, { productId: fone, quantity: 6, unitPrice: 19.9, transferPrice: 12 })).ok).toBe(true);
    expect((await loadDisplay(actor, displayId, { productId: cabo, quantity: 3, unitPrice: 24.9, transferPrice: 15 })).ok).toBe(true);
    expect(await stockOf(fone)).toBe(4);
    expect(await stockOf(cabo)).toBe(0);

    const tooMuch = await loadDisplay(actor, displayId, { productId: cabo, quantity: 1, unitPrice: 24.9, transferPrice: 15 });
    expect(tooMuch.ok).toBe(false);
    // Repasse acima do preço de venda é recusado.
    expect(
      (await loadDisplay(actor, displayId, { productId: fone, quantity: 1, unitPrice: 10, transferPrice: 11 })).ok
    ).toBe(false);
    expect(await stockOf(cabo)).toBe(0);
    expect(await stockOf(fone)).toBe(4);

    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.units).toBe(9);
    expect(totals.retailValue).toBeCloseTo(6 * 19.9 + 3 * 24.9, 2);
  });

  it("2) recolher devolve ao estoque; não recolhe mais do que tem", async () => {
    expect((await returnFromDisplay(actor, displayId, { productId: fone, quantity: 1 })).ok).toBe(true);
    expect(await stockOf(fone)).toBe(5);
    expect((await returnFromDisplay(actor, displayId, { productId: fone, quantity: 99 })).ok).toBe(false);
  });

  it("3) acerto sem PDV: o que faltou na contagem entra sem registro, cobrado pelo preço de venda", async () => {
    // Expositor tem 5 fones e 3 cabos. Contei 2 fones; cabos não informados (não mexeu).
    const result = await settleDisplay(actor, displayId, { counts: [{ productId: fone, remaining: 2 }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(s.itemsSold).toBe(3);
    expect(s.unregisteredItems).toBe(3);
    expect(Number(s.grossAmount)).toBeCloseTo(59.7, 2);
    // Venda não registrada é cobrada pelo preço de venda: o revendedor não ganha nessas unidades.
    expect(Number(s.commissionAmount)).toBeCloseTo(0, 2);
    expect(Number(s.netAmount)).toBeCloseTo(59.7, 2); // 3 × 19,90
    expect(s.paidAt).toBeNull();

    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(item.quantity).toBe(2);
    expect(await stockOf(fone)).toBe(5); // venda no ponto não mexe no estoque da loja
  });

  it("4) contagem acima do saldo é recusada", async () => {
    const result = await settleDisplay(actor, displayId, { counts: [{ productId: cabo, remaining: 4 }] });
    expect(result.ok).toBe(false);
  });

  it("5) receber em dinheiro dispensa o caixa da loja e entra no dos expositores; não recebe duas vezes", async () => {
    const pending = await prisma.displaySettlement.findFirstOrThrow({ where: { tenantId, paidAt: null } });
    const cash = () => getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()));

    // Parcela com a loja fechada.
    expect((await receiveSettlement(actor, pending.id, "CASH", { amount: 20 })).ok).toBe(true);
    expect((await cash()).balance).toBe(20);

    const registerId = (
      await prisma.cashRegister.create({ data: { tenantId, openedById: actor.id, openingAmount: 50 } })
    ).id;
    const before = await getCashSummary(tenantId, registerId);
    expect((await receiveSettlement(actor, pending.id, "CASH")).ok).toBe(true);
    const after = await getCashSummary(tenantId, registerId);
    expect(after.expectedInDrawer).toBeCloseTo(before.expectedInDrawer, 2); // caixa da loja intacto
    expect((await cash()).balance).toBeCloseTo(59.7, 2);

    expect((await receiveSettlement(actor, pending.id, "PIX")).ok).toBe(false);
    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.pendingAmount).toBe(0);
  });

  it("5b) retirada não passa do saldo, nem com duas ao mesmo tempo", async () => {
    const out = (amount: number) => createDisplayCashEntry(actor, { type: "OUT", amount, description: "banco" });
    expect((await out(60)).ok).toBe(false);
    const both = await Promise.all([out(40), out(40)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const { balance, monthIn, monthOut } = await getDisplayCashOverview(tenantId, monthRange(currentMonthStartISO()));
    expect([balance, monthIn, monthOut]).toEqual([19.7, 59.7, 40]);
  });

  it("5c) só o Administrador entra; Gerente depende da autorização", async () => {
    const manager = await prisma.user.create({
      data: { tenantId, name: "Gerente QA", email: `g@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "MANAGER" },
    });
    expect(await hasDisplayCashAccess({ id: actor.id, role: "ADMIN" })).toBe(true);
    expect(await hasDisplayCashAccess(manager)).toBe(false);
    await prisma.user.update({ where: { id: manager.id }, data: { canAccessDisplayCash: true } });
    expect(await hasDisplayCashAccess(manager)).toBe(true);
    // Rebaixado: a autorização antiga não vale mais.
    expect(await hasDisplayCashAccess({ id: manager.id, role: "SELLER" })).toBe(false);
  });

  it("6) acerto já recebido em Pix não toca no caixa", async () => {
    const register = await prisma.cashRegister.findFirstOrThrow({ where: { tenantId, status: "OPEN" } });
    const before = await getCashSummary(tenantId, register.id);
    const result = await settleDisplay(actor, displayId, {
      counts: [{ productId: cabo, remaining: 1 }],
      paymentMethod: "PIX",
    });
    expect(result.ok).toBe(true);
    const after = await getCashSummary(tenantId, register.id);
    expect(after.expectedInDrawer).toBe(before.expectedInDrawer);

    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.pendingAmount).toBe(0);
    expect(totals.monthItems).toBe(5);
  });

  it("7) preço e repasse: revendedor vence o padrão, que vence a loja; carga pode guardar os dois", async () => {
    const pick = async () => {
      const list = await listPricedProducts(tenantId, { resellerId });
      return list.find((p) => p.id === fone)!;
    };
    expect(suggestedResellerPrice(await pick())).toBeCloseTo(19.9, 2);
    expect(suggestedTransferPrice(await pick())).toBeNull();

    expect((await setDefaultResellerPrice(tenantId, fone, { price: 15, transferPrice: 7 })).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(15);
    expect(suggestedTransferPrice(await pick())).toBe(7);

    // Só o repasse do revendedor: o preço continua o padrão.
    expect((await setResellerProductPrice(tenantId, resellerId, fone, { transferPrice: 6 })).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(15);
    expect(suggestedTransferPrice(await pick())).toBe(6);
    expect((await setResellerProductPrice(tenantId, resellerId, fone, { price: 17.5 })).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(17.5);
    expect(suggestedTransferPrice(await pick())).toBe(6);
    // Repasse maior que o preço é recusado.
    expect((await setResellerProductPrice(tenantId, resellerId, fone, { transferPrice: 20 })).ok).toBe(false);

    // Outro revendedor não enxerga os valores combinados com o primeiro.
    const other = await prisma.reseller.create({ data: { tenantId, name: "Mercado B" } });
    const forOther = (await listPricedProducts(tenantId, { resellerId: other.id })).find((p) => p.id === fone)!;
    expect(suggestedResellerPrice(forOther)).toBe(15);
    expect(suggestedTransferPrice(forOther)).toBe(7);

    const load = await loadDisplay(actor, displayId, {
      productId: fone,
      quantity: 1,
      unitPrice: 18,
      transferPrice: 8,
      saveAsResellerPrice: true,
    });
    expect(load.ok).toBe(true);
    expect(await pick()).toMatchObject({ resellerPrice: 18, resellerTransfer: 8 });
    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(Number(item.unitPrice)).toBe(18);
    expect(Number(item.transferPrice)).toBe(8);

    // Limpar os dois apaga a linha e volta ao padrão.
    expect((await setResellerProductPrice(tenantId, resellerId, fone, { price: null, transferPrice: null })).ok).toBe(true);
    expect(await prisma.resellerProductPrice.count({ where: { resellerId, productId: fone } })).toBe(0);
    expect(suggestedResellerPrice(await pick())).toBe(15);
  });

  it("8) repasse que vale: item → revendedor → padrão → preço inteiro (ganho zero)", async () => {
    const items = [
      { productId: fone, unitPrice: 20, transferPrice: 9 },
      { productId: cabo, unitPrice: 30, transferPrice: null },
    ];
    let map = await resolveItemTransfers(prisma, tenantId, resellerId, items);
    expect(map.get(fone)).toBe(9);
    expect(map.get(cabo)).toBe(30); // sem nada definido: o revendedor não ganha

    await setDefaultResellerPrice(tenantId, cabo, { transferPrice: 18 });
    map = await resolveItemTransfers(prisma, tenantId, resellerId, items);
    expect(map.get(cabo)).toBe(18);
    await setResellerProductPrice(tenantId, resellerId, cabo, { transferPrice: 16 });
    map = await resolveItemTransfers(prisma, tenantId, resellerId, items);
    expect(map.get(cabo)).toBe(16);
  });

  it("9) editar preço e repasse no expositor vale para o próximo acerto e pode virar o combinado", async () => {
    expect(
      (await updateDisplayItemPrice(actor, displayId, { productId: fone, unitPrice: 0, transferPrice: 0 })).ok
    ).toBe(false);
    expect(
      (await updateDisplayItemPrice(actor, displayId, { productId: fone, unitPrice: 10, transferPrice: 12 })).ok
    ).toBe(false);

    const before = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    const edit = await updateDisplayItemPrice(actor, displayId, {
      productId: fone,
      unitPrice: 21.5,
      transferPrice: 10,
      saveAsResellerPrice: true,
    });
    expect(edit.ok).toBe(true);
    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(Number(item.unitPrice)).toBe(21.5);
    expect(Number(item.transferPrice)).toBe(10);
    expect(item.quantity).toBe(before.quantity); // editar preço não mexe na quantidade
    expect((await listPricedProducts(tenantId, { resellerId })).find((p) => p.id === fone)).toMatchObject({
      resellerPrice: 21.5,
      resellerTransfer: 10,
    });

    // Extravio cobrado do revendedor usa o repasse — o novo (R$ 10) já vale.
    const result = await settleDisplay(actor, displayId, {
      counts: [{ productId: fone, remaining: before.quantity - 1 }],
      occurrences: [{ productId: fone, type: "LOST", quantity: 1, chargeReseller: true, reason: "sumiu do ponto" }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(Number(s.grossAmount)).toBeCloseTo(0, 2);
    expect(Number(s.netAmount)).toBeCloseTo(10, 2);
    expect(Number(s.lossesCharged)).toBeCloseTo(10, 2);
    expect(Number(s.commissionAmount)).toBeCloseTo(0, 2);
  });
});
