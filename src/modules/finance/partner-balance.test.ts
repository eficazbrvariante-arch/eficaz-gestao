import { describe, expect, it } from "vitest";
import { computeDisplayBalance } from "@/modules/displays/financial";
import { computeMobileBalance } from "@/modules/br-mobile/mobile-balance";
import { computePartnerBalance, type PartnerSale } from "./partner-balance";

const sale = (paymentMethod: string, total: number, transferTotal: number): PartnerSale => ({ paymentMethod, total, transferTotal });
/** Caso base do dono: vendido 235, comissão 47, parte da Eficaz BR 188. */
const base = [sale("PIX", 35, 28), sale("CASH", 55, 45), sale("DEBIT", 45, 35), sale("CREDIT", 100, 80)];
const all = (paymentMethod: string) => base.map((s) => ({ ...s, paymentMethod }));

describe("conta única: casos obrigatórios (vendido 235, comissão 47)", () => {
  it("1. expositor com Pix 35, dinheiro 55 e cartão 145: deve 43", () => {
    expect(computePartnerBalance("DISPLAY", base)).toMatchObject({
      totalSold: 235, commission: 47, storeShare: 188, receivedByStore: 145, heldByPartner: 90, balance: 43, toTransfer: 43, toPay: 0,
    });
  });
  it("2. entrega 55 devendo 43: a Eficaz BR deve 12; paga 12 e zera", () => {
    expect(computePartnerBalance("DISPLAY", base, { transfersMade: 55 })).toMatchObject({ balance: -12, toPay: 12, toTransfer: 0 });
    expect(computePartnerBalance("DISPLAY", base, { transfersMade: 55, commissionsPaid: 12 }).balance).toBe(0);
  });
  it("3. motoboy: Pix, débito e crédito na Eficaz BR, só o dinheiro com ele: deve 8", () => {
    expect(computePartnerBalance("MOBILE", base)).toMatchObject({ receivedByStore: 180, heldByPartner: 55, balance: 8 });
  });
  it.each(["DISPLAY", "MOBILE"] as const)("4. tudo no cartão (%s): a Eficaz BR deve 47", (channel) => {
    expect(computePartnerBalance(channel, all("CREDIT"))).toMatchObject({ balance: -47, toPay: 47 });
    expect(computePartnerBalance(channel, all("DEBIT")).balance).toBe(-47);
  });
  it.each(["DISPLAY", "MOBILE"] as const)("5. tudo em dinheiro (%s): deve 188", (channel) => {
    expect(computePartnerBalance(channel, all("CASH")).balance).toBe(188);
  });
  it("6. deve 188 e entrega 100: faltam 88", () => {
    expect(computePartnerBalance("DISPLAY", all("CASH"), { transfersMade: 100 }).balance).toBe(88);
  });
  it("7. crédito de 12 e obrigação nova de 50: deve 38", () => {
    expect(computePartnerBalance("MOBILE", [sale("CASH", 60, 50)], { previous: -12 }).balance).toBe(38);
  });
  it("tudo no Pix: o expositor deve 188 e o motoboy recebe 47", () => {
    expect(computePartnerBalance("DISPLAY", all("PIX")).balance).toBe(188);
    expect(computePartnerBalance("MOBILE", all("PIX")).balance).toBe(-47);
  });
});

describe("conta única: outras situações", () => {
  it("centavos somados muitas vezes não criam diferença", () => {
    const many = Array.from({ length: 1000 }, () => sale("CASH", 0.1, 0.07));
    expect(computePartnerBalance("MOBILE", many)).toMatchObject({ totalSold: 100, commission: 30, balance: 70 });
  });
  it("venda abaixo da parte da loja: o prejuízo é de quem vendeu", () => {
    expect(computePartnerBalance("DISPLAY", [sale("CASH", 20, 28)])).toMatchObject({ commission: -8, balance: 28 });
  });
  it("comissão paga em partes e perda cobrada", () => {
    expect(computePartnerBalance("MOBILE", all("PIX"), { commissionsPaid: 20 }).balance).toBe(-27);
    expect(computePartnerBalance("MOBILE", all("PIX"), { commissionsPaid: 20, losses: 30 }).balance).toBe(3);
  });
  it("dois acertos seguidos dão o mesmo que um só", () => {
    const first = computePartnerBalance("MOBILE", base.slice(0, 2), { transfersMade: 10 });
    expect(computePartnerBalance("MOBILE", base.slice(2), { previous: first.balance }).balance).toBe(
      computePartnerBalance("MOBILE", base, { transfersMade: 10 }).balance
    );
  });
});

describe("todas as telas dão o mesmo valor", () => {
  // Sorteio com semente fixa: o teste repete sempre os mesmos 300 casos.
  let seed = 7;
  const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const cases = Array.from({ length: 300 }, () => {
    const sales = Array.from({ length: random(8) }, () => {
      const total = random(20_000) + 1;
      return sale(["CASH", "PIX", "DEBIT", "CREDIT"][random(4)], total / 100, random(total + 1) / 100);
    });
    return { sales, previous: (random(20_000) - 10_000) / 100 };
  });

  it("ficha do expositor", () => {
    for (const { sales, previous } of cases) {
      const sum = (list: PartnerSale[], key: "total" | "transferTotal") => list.reduce((acc, s) => acc + s[key], 0);
      const settlements = [{ netAmount: 100, paidAmount: 100 - previous, dueDate: null, paidAt: previous > 0 ? null : new Date() }];
      const screen = computeDisplayBalance({
        openTransfer: sum(sales, "transferTotal"),
        card: sum(sales.filter((s) => s.paymentMethod === "DEBIT" || s.paymentMethod === "CREDIT"), "total"),
        settlements,
      });
      expect(screen.balance).toBeCloseTo(computePartnerBalance("DISPLAY", sales, { previous }).balance, 2);
    }
  });
  it("acerto e celular do motoboy", () => {
    for (const { sales, previous } of cases) {
      expect(computeMobileBalance(sales, { previous }).due).toBe(computePartnerBalance("MOBILE", sales, { previous }).balance);
    }
  });
});
