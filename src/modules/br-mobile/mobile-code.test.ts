import { describe, expect, it } from "vitest";
import { mobileResellerSchema, mobileShipmentSchema } from "@/lib/validations/br-mobile";
import { formatCpf, maskCpf, nextMobileCode } from "./mobile-code";

describe("BR Mobile: código e CPF", () => {
  it("segue do maior código, ignorando os de expositor", () => {
    expect(nextMobileCode([])).toBe("MB-001");
    expect(nextMobileCode(["MB-002", null, "EXP-050", "mb-009"])).toBe("MB-010");
  });
  it("esconde o CPF de quem não é Admin", () => {
    expect(maskCpf("52998224725")).toBe("***.982.***-**");
    expect(formatCpf("52998224725")).toBe("529.982.247-25");
  });
});

describe("BR Mobile: validações", () => {
  const person = {
    name: "Motoboy de Teste", document: "529.982.247-25", phone: "(11) 98765-4321", addressCity: "São Paulo",
    mobileCategory: "MOTOBOY", mobilePayments: ["PIX"], status: "ACTIVE", creditLimit: 300,
  };
  it("guarda CPF e telefone só com números", () => {
    expect(mobileResellerSchema.parse(person)).toMatchObject({ document: "52998224725", phone: "11987654321" });
  });
  it("placa antiga e Mercosul, com ou sem traço; vazia também passa", () => {
    const plate = (motoPlate: string) => mobileResellerSchema.parse({ ...person, motoPlate }).motoPlate;
    expect(["abc-1234", "ABC 1d23", ""].map(plate)).toEqual(["ABC1234", "ABC1D23", ""]);
  });
  it.each([{ document: "111.111.111-11" }, { phone: "123" }, { creditLimit: 0 }, { photoUrl: "https://outro.site/a.jpg" }, { motoPlate: "AB1234" }, { motoPlate: "ABC12345" }])(
    "recusa %o",
    (wrong) => expect(mobileResellerSchema.safeParse({ ...person, ...wrong }).success).toBe(false)
  );
  const item = { productId: "p1", quantity: 1, unitPrice: 20, transferPrice: 9 };
  it.each([
    [[]],
    [[item, item]],
    [[{ ...item, transferPrice: 21 }]],
    [[{ ...item, quantity: 1.5 }]],
  ])("recusa envio inválido %#", (items) => {
    expect(mobileShipmentSchema.safeParse({ clientRequestId: "12345678", items }).success).toBe(false);
  });
});
