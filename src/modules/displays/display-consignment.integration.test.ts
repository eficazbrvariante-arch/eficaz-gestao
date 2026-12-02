/**
 * Expositores em consignação: carga (sai do estoque da loja), recolhimento
 * (volta), acerto (vendido = saldo − contagem, comissão descontada) e
 * recebimento — em dinheiro, entra como suprimento no caixa aberto. Banco
 * `dev-local`, fixture própria (mesmo padrão dos demais testes de integração).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { getCashSummary } from "@/modules/cash/cash-service";
import {
  getDisplaysOverview,
  listPricedProducts,
  loadDisplay,
  receiveSettlement,
  returnFromDisplay,
  setDefaultResellerCommission,
  setDefaultResellerPrice,
  setResellerProductCommission,
  setResellerProductPrice,
  settleDisplay,
  suggestNextDisplayCode,
  updateDisplayItemPrice,
  suggestedResellerPrice,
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
    data: { tenantId, name: "Mercado QA", commissionPercent: 20, status: "ACTIVE" },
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
    expect((await loadDisplay(actor, displayId, { productId: fone, quantity: 6, unitPrice: 19.9 })).ok).toBe(true);
    expect((await loadDisplay(actor, displayId, { productId: cabo, quantity: 3, unitPrice: 24.9 })).ok).toBe(true);
    expect(await stockOf(fone)).toBe(4);
    expect(await stockOf(cabo)).toBe(0);

    const tooMuch = await loadDisplay(actor, displayId, { productId: cabo, quantity: 1, unitPrice: 24.9 });
    expect(tooMuch.ok).toBe(false);
    expect(await stockOf(cabo)).toBe(0);

    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.units).toBe(9);
    expect(totals.retailValue).toBeCloseTo(6 * 19.9 + 3 * 24.9, 2);
  });

  it("2) recolher devolve ao estoque; não recolhe mais do que tem", async () => {
    expect((await returnFromDisplay(actor, displayId, { productId: fone, quantity: 1 })).ok).toBe(true);
    expect(await stockOf(fone)).toBe(5);
    expect((await returnFromDisplay(actor, displayId, { productId: fone, quantity: 99 })).ok).toBe(false);
  });

  it("3) acerto apura o vendido, desconta a comissão e fica a receber", async () => {
    // Expositor tem 5 fones e 3 cabos. Contei 2 fones; cabos não informados (não mexeu).
    const result = await settleDisplay(actor, displayId, { counts: [{ productId: fone, remaining: 2 }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(s.itemsSold).toBe(3);
    expect(Number(s.grossAmount)).toBeCloseTo(59.7, 2);
    expect(Number(s.commissionAmount)).toBeCloseTo(11.94, 2);
    expect(Number(s.netAmount)).toBeCloseTo(47.76, 2);
    expect(s.paidAt).toBeNull();

    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(item.quantity).toBe(2);
    expect(await stockOf(fone)).toBe(5); // venda no ponto não mexe no estoque da loja
  });

  it("4) contagem acima do saldo é recusada", async () => {
    const result = await settleDisplay(actor, displayId, { counts: [{ productId: cabo, remaining: 4 }] });
    expect(result.ok).toBe(false);
  });

  it("5) receber em dinheiro exige caixa aberto e entra na gaveta como suprimento; não recebe duas vezes", async () => {
    const pending = await prisma.displaySettlement.findFirstOrThrow({ where: { tenantId, paidAt: null } });
    expect((await receiveSettlement(actor, pending.id, "CASH")).ok).toBe(false);

    const registerId = (
      await prisma.cashRegister.create({ data: { tenantId, openedById: actor.id, openingAmount: 50 } })
    ).id;
    const before = await getCashSummary(tenantId, registerId);
    expect((await receiveSettlement(actor, pending.id, "CASH")).ok).toBe(true);
    const after = await getCashSummary(tenantId, registerId);
    expect(after.expectedInDrawer).toBeCloseTo(before.expectedInDrawer + 47.76, 2);

    expect((await receiveSettlement(actor, pending.id, "PIX")).ok).toBe(false);
    const { totals } = await getDisplaysOverview(tenantId);
    expect(totals.pendingAmount).toBe(0);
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

  it("7) preço: revendedor vence o padrão, que vence o preço da loja; carga pode guardar o preço", async () => {
    const pick = async () => {
      const list = await listPricedProducts(tenantId, { resellerId });
      return list.find((p) => p.id === fone)!;
    };
    expect(suggestedResellerPrice(await pick())).toBeCloseTo(19.9, 2);

    expect((await setDefaultResellerPrice(tenantId, fone, 15)).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(15);

    expect((await setResellerProductPrice(tenantId, resellerId, fone, 17.5)).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(17.5);

    // Outro revendedor não enxerga o preço combinado com o primeiro.
    const other = await prisma.reseller.create({ data: { tenantId, name: "Mercado B" } });
    const forOther = (await listPricedProducts(tenantId, { resellerId: other.id })).find((p) => p.id === fone)!;
    expect(suggestedResellerPrice(forOther)).toBe(15);

    const load = await loadDisplay(actor, displayId, {
      productId: fone,
      quantity: 1,
      unitPrice: 18,
      saveAsResellerPrice: true,
    });
    expect(load.ok).toBe(true);
    expect((await pick()).resellerPrice).toBe(18);
    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(Number(item.unitPrice)).toBe(18);

    expect((await setResellerProductPrice(tenantId, resellerId, fone, null)).ok).toBe(true);
    expect(suggestedResellerPrice(await pick())).toBe(15);
  });

  it("8) comissão por produto: combinada com o revendedor → padrão do produto → geral (% ou R$/un.)", async () => {
    // Expositor agora: 3 fones a R$ 18 e 1 cabo a R$ 24,90. Geral do revendedor: 20%.
    expect((await setDefaultResellerCommission(tenantId, cabo, { type: "FIXED", value: 5 })).ok).toBe(true);
    expect((await setResellerProductCommission(tenantId, resellerId, fone, { type: "PERCENT", value: 10 })).ok).toBe(
      true
    );
    const listed = await listPricedProducts(tenantId, { resellerId });
    expect(listed.find((p) => p.id === cabo)!.defaultCommission).toEqual({ type: "FIXED", value: 5 });
    expect(listed.find((p) => p.id === fone)!.resellerCommission).toEqual({ type: "PERCENT", value: 10 });

    // Vende 2 fones (36,00 × 10% = 3,60) e 1 cabo (R$ 5 fixo) → comissão 8,60.
    const result = await settleDisplay(actor, displayId, {
      counts: [
        { productId: fone, remaining: 1 },
        { productId: cabo, remaining: 0 },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(Number(s.grossAmount)).toBeCloseTo(60.9, 2);
    expect(Number(s.commissionAmount)).toBeCloseTo(8.6, 2);
    expect(Number(s.netAmount)).toBeCloseTo(52.3, 2);

    const lines = await prisma.displayMovement.findMany({ where: { settlementId: s.id } });
    const foneLine = lines.find((l) => l.productId === fone)!;
    const caboLine = lines.find((l) => l.productId === cabo)!;
    expect(foneLine.commissionType).toBe("PERCENT");
    expect(Number(foneLine.commissionAmount)).toBeCloseTo(3.6, 2);
    expect(caboLine.commissionType).toBe("FIXED");
    expect(Number(caboLine.commissionValue)).toBe(5);
    expect(Number(caboLine.commissionAmount)).toBe(5);

    // Sem regra no produto, vale a geral — agora em R$ fixo por unidade.
    expect((await setResellerProductCommission(tenantId, resellerId, fone, null)).ok).toBe(true);
    await prisma.reseller.update({ where: { id: resellerId }, data: { commissionType: "FIXED", commissionFixed: 3 } });
    expect((await loadDisplay(actor, displayId, { productId: fone, quantity: 2, unitPrice: 18 })).ok).toBe(true);
    const second = await settleDisplay(actor, displayId, { counts: [{ productId: fone, remaining: 0 }] });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const s2 = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: second.data.settlementId } });
    expect(Number(s2.grossAmount)).toBeCloseTo(54, 2); // 3 × 18
    expect(Number(s2.commissionAmount)).toBeCloseTo(9, 2); // 3 × R$ 3
    expect(Number(s2.commissionPercent)).toBe(0);

    // Acertos antigos não mudam quando a regra muda.
    const old = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: s.id } });
    expect(Number(old.commissionAmount)).toBeCloseTo(8.6, 2);
  });

  it("9) editar o preço de um produto no expositor vale no próximo acerto e pode virar o preço combinado", async () => {
    // Expositor vazio depois do teste 8: carrega 2 fones a R$ 18.
    expect((await loadDisplay(actor, displayId, { productId: fone, quantity: 2, unitPrice: 18 })).ok).toBe(true);

    expect((await updateDisplayItemPrice(actor, displayId, { productId: fone, unitPrice: 0 })).ok).toBe(false);
    expect((await updateDisplayItemPrice(actor, displayId, { productId: cabo, unitPrice: 30 })).ok).toBe(false); // não está no expositor

    const edit = await updateDisplayItemPrice(actor, displayId, {
      productId: fone,
      unitPrice: 21.5,
      saveAsResellerPrice: true,
    });
    expect(edit.ok).toBe(true);
    const item = await prisma.displayItem.findFirstOrThrow({ where: { displayId, productId: fone } });
    expect(Number(item.unitPrice)).toBe(21.5);
    expect(item.quantity).toBe(2); // editar preço não mexe na quantidade
    expect((await listPricedProducts(tenantId, { resellerId })).find((p) => p.id === fone)!.resellerPrice).toBe(21.5);

    const result = await settleDisplay(actor, displayId, { counts: [{ productId: fone, remaining: 1 }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(Number(s.grossAmount)).toBeCloseTo(21.5, 2);
  });
});
