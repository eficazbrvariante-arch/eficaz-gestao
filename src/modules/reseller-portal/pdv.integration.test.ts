/**
 * PDV do Portal do Representante e administrativo: venda com baixa no
 * expositor, sem vender sem estoque nem gravar duas vezes, isolamento entre
 * revendedores, cancelamento, fechamento de caixa (que não quita nada), PIN e
 * o acerto da loja juntando vendas do PDV + o que faltou sem registro.
 * Banco `dev-local`, fixture própria.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { receiveSettlement, settleDisplay } from "@/modules/displays/display-service";
import { changeResellerPinBySelf, setResellerPin, setResellerPortalAccess, verifyResellerPin } from "./portal-service";
import { countPendingCashClosings, listStoreCashClosings, setCashClosingReviewed } from "./closing-review";
import {
  cancelResellerSale,
  createCashClosing,
  createResellerSale,
  editResellerSale,
  getPdvCatalog,
  getResellerAdminOverview,
  listResellerSales,
  previewCashClosing,
} from "./pdv-service";

const SUBDOMAIN = "qa-reseller-pdv-test";
const USERNAME = `qa_pdv_${Date.now().toString(36)}`.slice(0, 20);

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

beforeAll(async () => {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) await prisma.tenant.delete({ where: { id: previous.id } });

  tenantId = (
    await prisma.tenant.create({ data: { name: "QA PDV", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` } })
  ).id;
  const admin = await prisma.user.create({
    data: { tenantId, name: "Admin QA", email: `admin2@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
  });
  actor = { id: admin.id, name: admin.name, tenantId };
  cabo = (
    await prisma.product.create({
      data: { tenantId, name: "Cabo USB Tipo-C 25W", barcode: "7890000000011", salePrice: 25, costPrice: 6 },
    })
  ).id;
  fone = (await prisma.product.create({ data: { tenantId, name: "Fone QA", salePrice: 40, costPrice: 15 } })).id;
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: "Loja teste", status: "ACTIVE" } })).id;
  otherResellerId = (await prisma.reseller.create({ data: { tenantId, name: "Outra loja", status: "ACTIVE" } })).id;
  displayId = (
    await prisma.display.create({ data: { tenantId, code: "EXP-001", resellerId, status: "INSTALLED" } })
  ).id;
  otherDisplayId = (
    await prisma.display.create({ data: { tenantId, code: "EXP-002", resellerId: otherResellerId, status: "INSTALLED" } })
  ).id;
  // Exemplo do pedido: venda R$ 20,00, repasse R$ 9,00 → ganho R$ 11,00 (55%).
  await prisma.displayItem.createMany({
    data: [
      { tenantId, displayId, productId: cabo, quantity: 15, unitPrice: 20, transferPrice: 9 },
      { tenantId, displayId, productId: fone, quantity: 3, unitPrice: 40, transferPrice: null },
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

async function qty(productId: string, display = displayId) {
  return (await prisma.displayItem.findFirstOrThrow({ where: { displayId: display, productId } })).quantity;
}

describe("PDV do Portal do Representante", () => {
  it("1) catálogo do PDV traz preço de venda e estoque — nunca repasse, custo ou ganho", async () => {
    const catalog = await getPdvCatalog(tenantId, resellerId);
    expect(catalog.displays.map((d) => d.label)).toEqual(["Meu expositor"]);
    const item = catalog.products.find((p) => p.productId === cabo)!;
    expect(item).toMatchObject({ price: 20, stock: 15, barcode: "7890000000011" });
    const keys = Object.keys(item);
    for (const hidden of ["transferPrice", "costPrice", "gain", "margin"]) expect(keys).not.toContain(hidden);
  });

  it("2) venda baixa o expositor com preço e repasse do servidor; mesmo envio não grava duas vezes", async () => {
    const input = sale([{ productId: cabo, quantity: 2 }], { clientRequestId: "req-dup-1" });
    const first = await createResellerSale(tenantId, resellerId, input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data).toMatchObject({ number: 1, total: 40, status: "COMPLETED" });
    expect(await qty(cabo)).toBe(13);

    const again = await createResellerSale(tenantId, resellerId, input);
    expect(again.ok && again.data.id).toBe(first.data.id);
    expect(await qty(cabo)).toBe(13);

    const saved = await prisma.resellerSale.findUniqueOrThrow({ where: { id: first.data.id } });
    expect(Number(saved.transferTotal)).toBe(18);
  });

  it("3) não vende sem estoque, nem produto de outro expositor, nem com carrinho vazio", async () => {
    expect((await createResellerSale(tenantId, resellerId, sale([{ productId: fone, quantity: 4 }]))).ok).toBe(false);
    expect(await qty(fone)).toBe(3);
    // Expositor de outro revendedor.
    expect(
      (await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }], { displayId: otherDisplayId }))).ok
    ).toBe(false);
    expect(await qty(cabo, otherDisplayId)).toBe(5);
    expect((await createResellerSale(tenantId, resellerId, sale([]))).ok).toBe(false);
  });

  it("4) produto sem repasse definido: o repasse é o preço inteiro (ganho zero)", async () => {
    const result = await createResellerSale(tenantId, resellerId, sale([{ productId: fone, quantity: 1 }], { paymentMethod: "CASH" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await prisma.resellerSale.findUniqueOrThrow({ where: { id: result.data.id } });
    expect(Number(saved.transferTotal)).toBe(40);
  });

  it("5) cancelar devolve ao expositor; outro revendedor não cancela; não cancela duas vezes", async () => {
    const created = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 1 }]));
    if (!created.ok) throw new Error(created.error);
    expect(await qty(cabo)).toBe(12);

    expect((await cancelResellerSale(tenantId, otherResellerId, created.data.id, "")).ok).toBe(false);
    expect((await cancelResellerSale(tenantId, resellerId, created.data.id, "cliente desistiu")).ok).toBe(true);
    expect(await qty(cabo)).toBe(13);
    expect((await cancelResellerSale(tenantId, resellerId, created.data.id, "")).ok).toBe(false);
    expect((await listResellerSales(tenantId, otherResellerId)).length).toBe(0);
  });

  it("6) fechamento de caixa: 10 unidades = R$ 200 vendidos, R$ 90 de repasse, R$ 110 de ganho; não quita", async () => {
    // Limpa o que já foi vendido para o exemplo ficar redondo.
    await prisma.resellerSale.updateMany({
      where: { resellerId, status: "COMPLETED" },
      data: { status: "CANCELED" },
    });
    for (const [n, method] of [
      [4, "PIX"],
      [3, "CASH"],
      [2, "DEBIT"],
      [1, "CREDIT"],
    ] as const) {
      const r = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: n }], { paymentMethod: method }));
      expect(r.ok).toBe(true);
    }
    const preview = await previewCashClosing(tenantId, resellerId);
    expect(preview).toMatchObject({
      salesCount: 4,
      itemsSold: 10,
      total: 200,
      transferTotal: 90,
      gainTotal: 110,
      pixTotal: 80,
      cashTotal: 60,
      debitTotal: 40,
      creditTotal: 20,
    });

    expect((await createCashClosing(tenantId, resellerId)).ok).toBe(true);
    expect((await createCashClosing(tenantId, resellerId)).ok).toBe(false); // nada novo para fechar
    expect((await previewCashClosing(tenantId, resellerId)).salesCount).toBe(0);

    // A loja recebe a cópia: meios de pagamento, as 4 vendas e o aviso de "novo".
    const [copy] = await listStoreCashClosings(tenantId, { resellerId, onlyPending: true });
    expect(copy).toMatchObject({ total: 200, pixTotal: 80, cashTotal: 60, debitTotal: 40, creditTotal: 20, reviewedAt: null });
    expect(copy.sales.map((s) => s.paymentMethod).sort()).toEqual(["CASH", "CREDIT", "DEBIT", "PIX"]);
    expect(copy.sales.reduce((acc, s) => acc + s.total, 0)).toBe(200);
    expect(copy.sales.every((s) => s.items.reduce((acc, i) => acc + i.total, 0) === s.total)).toBe(true);
    const pendingBefore = await countPendingCashClosings(tenantId);
    expect(await setCashClosingReviewed("outra-empresa", copy.id, true, "x")).toBe(false);
    expect(await setCashClosingReviewed(tenantId, copy.id, true, "Dono")).toBe(true);
    expect(await countPendingCashClosings(tenantId)).toBe(pendingBefore - 1);
    expect((await listStoreCashClosings(tenantId, { resellerId }))[0]).toMatchObject({ reviewedByName: "Dono" });

    // Fechar o caixa não quita o repasse.
    const overview = await getResellerAdminOverview(tenantId, resellerId);
    expect(overview.pending.unsettledTransfer).toBe(90);
    expect(overview.realized.gain).toBe(110);
    // Venda já fechada não pode ser cancelada.
    const closed = await prisma.resellerSale.findFirstOrThrow({ where: { resellerId, status: "COMPLETED" } });
    expect((await cancelResellerSale(tenantId, resellerId, closed.id, "")).ok).toBe(false);
  });

  it("7) administrativo mostra potencial e ganho por produto do próprio expositor", async () => {
    const overview = await getResellerAdminOverview(tenantId, resellerId);
    expect(overview.displays).toHaveLength(1);
    const item = overview.displays[0].items.find((i) => i.productId === cabo)!;
    expect(item).toMatchObject({ quantity: 3, unitPrice: 20, transferPrice: 9, gain: 11, margin: 55 });
    expect(overview.stock.potentialRevenue).toBe(3 * 20 + 2 * 40);
    expect(overview.stock.potentialGain).toBe(3 * 11);
  });

  it("8) acerto da loja junta as vendas do PDV com o que faltou sem registro; quita só ao receber", async () => {
    // Expositor: 3 cabos e 2 fones no sistema. Na contagem, só 2 cabos (1 sem registro).
    const result = await settleDisplay(actor, displayId, { counts: [{ productId: cabo, remaining: 2 }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: result.data.settlementId } });
    expect(s.itemsSold).toBe(11);
    expect(s.unregisteredItems).toBe(1);
    expect(Number(s.grossAmount)).toBe(220);
    // 10 vendidos no PDV (repasse 90, ganho 110) + 1 sem registro cobrado pelo preço de venda (20).
    expect(Number(s.netAmount)).toBe(110);
    expect(Number(s.commissionAmount)).toBe(110);
    expect(s.paidAt).toBeNull();
    expect(await qty(cabo)).toBe(2);

    let overview = await getResellerAdminOverview(tenantId, resellerId);
    // R$ 60,00 das vendas foram no cartão, na máquina da loja: já estão pagos.
    expect(overview.pending).toMatchObject({ unsettledTransfer: 0, settledUnpaid: 50, total: 50 });

    // Vendas acertadas não entram de novo no próximo acerto.
    const second = await settleDisplay(actor, displayId, { counts: [] });
    expect(second.ok).toBe(true);
    if (second.ok) {
      const s2 = await prisma.displaySettlement.findUniqueOrThrow({ where: { id: second.data.settlementId } });
      expect(s2.itemsSold).toBe(0);
    }

    expect((await receiveSettlement(actor, s.id, "PIX")).ok).toBe(true);
    overview = await getResellerAdminOverview(tenantId, resellerId);
    expect(overview.pending.total).toBe(0);
  });

  it("9) PIN: loja define, confere no servidor, 5 erros bloqueiam; revendedor cria o 1º com a senha", async () => {
    expect((await verifyResellerPin(resellerId, "1234")).ok).toBe(false); // sem PIN ainda

    await setResellerPortalAccess(tenantId, resellerId, { username: USERNAME, password: "senha-forte-1", enabled: true });
    expect((await changeResellerPinBySelf(resellerId, { password: "errada", newPin: "2468" })).ok).toBe(false);
    expect((await changeResellerPinBySelf(resellerId, { password: "senha-forte-1", newPin: "2468" })).ok).toBe(true);
    expect((await verifyResellerPin(resellerId, "2468")).ok).toBe(true);

    // Troca exige o PIN atual.
    expect((await changeResellerPinBySelf(resellerId, { currentPin: "0000", newPin: "1357" })).ok).toBe(false);
    for (let i = 0; i < 5; i++) await verifyResellerPin(resellerId, "9999");
    expect((await verifyResellerPin(resellerId, "2468")).ok).toBe(false); // bloqueado

    // A loja redefine e desbloqueia.
    expect((await setResellerPin(tenantId, resellerId, "8642")).ok).toBe(true);
    expect((await verifyResellerPin(resellerId, "8642")).ok).toBe(true);
    // Loja de outro tenant não mexe.
    expect((await setResellerPin("outro-tenant", resellerId, "1111")).ok).toBe(false);
  });
  it("10) editar com o caixa aberto: pagamento e preço (repasse fica); não abaixo do repasse; depois do fechamento, não", async () => {
    const created = await createResellerSale(tenantId, resellerId, sale([{ productId: cabo, quantity: 2 }], { paymentMethod: "CASH" }));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const saleId = created.data.id;
    const item = await prisma.resellerSaleItem.findFirstOrThrow({ where: { saleId } });

    // Abaixo do repasse (R$ 9): recusa e não muda nada.
    const below = await editResellerSale(tenantId, resellerId, saleId, {
      paymentMethod: "PIX",
      prices: [{ itemId: item.id, unitPrice: 8 }],
    });
    expect(below.ok).toBe(false);
    expect((await prisma.resellerSale.findUniqueOrThrow({ where: { id: saleId } })).paymentMethod).toBe("CASH");

    // Outro revendedor não edita.
    const other = await editResellerSale(tenantId, otherResellerId, saleId, { paymentMethod: "PIX", prices: [] });
    expect(other.ok).toBe(false);

    // Dinheiro → Pix e R$ 20 → R$ 18: total 36, repasse continua 18 (2 × 9), ganho 18.
    const edited = await editResellerSale(tenantId, resellerId, saleId, {
      paymentMethod: "PIX",
      prices: [{ itemId: item.id, unitPrice: 18 }],
    });
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.data.payment).toEqual({ before: "Dinheiro", after: "Pix" });
      expect(edited.data.totalAfter).toBe(36);
    }
    const saved = await prisma.resellerSale.findUniqueOrThrow({ where: { id: saleId }, include: { items: true } });
    expect(saved.paymentMethod).toBe("PIX");
    expect(Number(saved.total)).toBe(36);
    expect(Number(saved.transferTotal)).toBe(18);
    expect(Number(saved.items[0].unitPrice)).toBe(18);
    expect(Number(saved.items[0].transferPrice)).toBe(9);

    // Sem mudança nenhuma: avisa.
    const same = await editResellerSale(tenantId, resellerId, saleId, {
      paymentMethod: "PIX",
      prices: [{ itemId: item.id, unitPrice: 18 }],
    });
    expect(same.ok).toBe(false);

    const listed = (await listResellerSales(tenantId, resellerId)).find((s) => s.id === saleId)!;
    expect(listed.canEdit).toBe(true);

    // Fechou o caixa: não edita mais.
    expect((await createCashClosing(tenantId, resellerId)).ok).toBe(true);
    const afterClose = await editResellerSale(tenantId, resellerId, saleId, { paymentMethod: "DEBIT", prices: [] });
    expect(afterClose.ok).toBe(false);
    expect((await listResellerSales(tenantId, resellerId)).find((s) => s.id === saleId)!.canEdit).toBe(false);
  });
});
