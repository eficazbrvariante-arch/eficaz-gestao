import { describe, expect, it } from "vitest";
import { formatCustomerPhone, normalizeCustomerPhone, resellerCustomerSchema } from "./display";

describe("normalizeCustomerPhone", () => {
  it("aceita celular e fixo com DDD, com ou sem 55 e máscara", () => {
    expect(normalizeCustomerPhone("(11) 98765-4321")).toBe("11987654321");
    expect(normalizeCustomerPhone("+55 11 98765-4321")).toBe("11987654321");
    expect(normalizeCustomerPhone("1133334444")).toBe("1133334444");
    expect(normalizeCustomerPhone("551133334444")).toBe("1133334444");
  });

  it("recusa sem DDD ou com dígitos a mais", () => {
    expect(normalizeCustomerPhone("98765-4321")).toBeNull();
    expect(normalizeCustomerPhone("119876543210")).toBeNull();
    expect(normalizeCustomerPhone("")).toBeNull();
  });

  it("formata de volta com máscara", () => {
    expect(formatCustomerPhone("11987654321")).toBe("(11) 98765-4321");
    expect(formatCustomerPhone("1133334444")).toBe("(11) 3333-4444");
  });
});

describe("resellerCustomerSchema", () => {
  const base = { name: "Ana", phone: "11987654321", consent: true };

  it("exige consentimento", () => {
    expect(resellerCustomerSchema.safeParse({ ...base, consent: false }).success).toBe(false);
    expect(resellerCustomerSchema.safeParse(base).success).toBe(true);
  });

  it("aniversário: dia e mês juntos e data possível", () => {
    expect(resellerCustomerSchema.safeParse({ ...base, birthDay: 10 }).success).toBe(false);
    expect(resellerCustomerSchema.safeParse({ ...base, birthDay: 30, birthMonth: 2 }).success).toBe(false);
    expect(resellerCustomerSchema.safeParse({ ...base, birthDay: 29, birthMonth: 2 }).success).toBe(true);
  });

  it("instagram sem @", () => {
    const parsed = resellerCustomerSchema.parse({ ...base, instagram: "@@ana.loja" });
    expect(parsed.instagram).toBe("ana.loja");
  });
});
