/**
 * Correção do crédito gerado por cancelamento de venda (`editSaleCancelCredit`),
 * contra o banco `dev-local`.
 *
 * Pré-requisito: rode `npm run qa:multitenant:seed` antes desta suíte.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { createSale, cancelSale } from "@/modules/sales/sale-service";
import { editSaleCancelCredit } from "@/modules/customers/customer-service";
import { loadQaTenant, SUBDOMAIN_A, SUBDOMAIN_B } from "@/modules/qa/qa-fixtures";

let a: Awaited<ReturnType<typeof loadQaTenant>>;
let b: Awaited<ReturnType<typeof loadQaTenant>>;

beforeAll(async () => {
  a = await loadQaTenant(SUBDOMAIN_A);
  b = await loadQaTenant(SUBDOMAIN_B);
});

async function balance() {
  const c = await prisma.customer.findUniqueOrThrow({
    where: { id: a.customer.id },
    select: { creditBalance: true },
  });
  return Number(c.creditBalance);
}

/** Vende 2 un. de productNormal (R$ 100) e cancela tudo — gera R$ 100 de crédito. */
async function cancelledSaleWithCredit() {
  const sale = await createSale(
    {
      tenantId: a.tenant.id,
      sellerId: a.seller.id,
      cashRegisterId: a.cashRegister.id,
      allowDiscount: true,
      allowFreeDiscount: true,
      allowFiado: true,
      operatorId: a.seller.id,
    },
    {
      sellerId: a.seller.id,
      customerId: a.customer.id,
      items: [{ productId: a.productNormal.id, variantId: "", quantity: 2, discount: 0 }],
      payments: [{ method: "CASH", amount: 100 }],
      cashReceived: 100,
    } as never
  );
  if (!sale.ok) throw new Error(sale.error);
  const cancel = await cancelSale(a.tenant.id, sale.saleId, a.admin.id, "QA crédito");
  if (!cancel.ok) throw new Error(cancel.error);
  return prisma.customerCreditMovement.findFirstOrThrow({
    where: { saleId: sale.saleId, type: "GRANTED" },
  });
}

describe("Editar crédito gerado por cancelamento de venda", () => {
  it("reduz, zera e devolve — o saldo do cliente acompanha e a venda fica cancelada", async () => {
    const granted = await cancelledSaleWithCredit();
    expect(Number(granted.amount)).toBe(100);
    const start = await balance();

    const reduce = await editSaleCancelCredit(a.tenant.id, granted.id, 50, "só um item", a.admin.id);
    expect(reduce).toMatchObject({ ok: true, before: 100, after: 50 });
    expect(await balance()).toBeCloseTo(start - 50, 2);

    const zero = await editSaleCancelCredit(a.tenant.id, granted.id, 0, "tirar tudo", a.admin.id);
    expect(zero).toMatchObject({ ok: true, before: 50, after: 0 });
    expect(await balance()).toBeCloseTo(start - 100, 2);

    const same = await editSaleCancelCredit(a.tenant.id, granted.id, 0, "de novo", a.admin.id);
    expect(same.ok).toBe(false);

    const back = await editSaleCancelCredit(a.tenant.id, granted.id, 30, "voltar parte", a.admin.id);
    expect(back).toMatchObject({ ok: true, before: 0, after: 30 });
    expect(await balance()).toBeCloseTo(start - 70, 2);

    const sale = await prisma.sale.findUniqueOrThrow({ where: { id: granted.saleId! } });
    expect(sale.status).toBe("CANCELLED");

    // Original preservado; ajustes ficam ligados à venda.
    const original = await prisma.customerCreditMovement.findUniqueOrThrow({ where: { id: granted.id } });
    expect(Number(original.amount)).toBe(100);
    const adjustments = await prisma.customerCreditMovement.count({
      where: { saleId: granted.saleId, type: { in: ["ADJUSTED_ADD", "ADJUSTED_REMOVE"] } },
    });
    expect(adjustments).toBe(3);
  });

  it("recusa valor acima do gerado e não reduz além do saldo que o cliente ainda tem", async () => {
    const granted = await cancelledSaleWithCredit();

    const tooHigh = await editSaleCancelCredit(a.tenant.id, granted.id, 150, "x", a.admin.id);
    expect(tooHigh.ok).toBe(false);

    // Simula o cliente já ter gastado o crédito: saldo fica R$ 20.
    await prisma.customer.update({ where: { id: a.customer.id }, data: { creditBalance: 20 } });
    const blocked = await editSaleCancelCredit(a.tenant.id, granted.id, 0, "x", a.admin.id);
    expect(blocked.ok).toBe(false);
    expect(await balance()).toBe(20);

    const allowed = await editSaleCancelCredit(a.tenant.id, granted.id, 80, "x", a.admin.id);
    expect(allowed.ok).toBe(true);
    expect(await balance()).toBe(0);
  });

  it("não deixa outra loja editar o crédito", async () => {
    const granted = await cancelledSaleWithCredit();
    const other = await editSaleCancelCredit(b.tenant.id, granted.id, 0, "x", b.admin.id);
    expect(other.ok).toBe(false);
  });
});
