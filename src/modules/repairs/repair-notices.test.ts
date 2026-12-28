import { describe, expect, it } from "vitest";
import { repairNoticeKind } from "./repair-notices";

const base = { status: "RECEIVED", total: 150, text: "Troca de tela", warranty: false } as const;

describe("repairNoticeKind", () => {
  it("OS nova com preço é serviço a fazer; sem preço ou com 'orçamento' escrito é orçamento", () => {
    expect(repairNoticeKind(base)).toBe("TODO");
    expect(repairNoticeKind({ ...base, total: 0 })).toBe("QUOTE");
    expect(repairNoticeKind({ ...base, text: "Fazer ORÇAMENTO da placa" })).toBe("QUOTE");
    expect(repairNoticeKind({ ...base, text: "orcamento" })).toBe("QUOTE");
  });

  it("garantia sem preço é serviço a fazer", () => {
    expect(repairNoticeKind({ ...base, total: 0, warranty: true })).toBe("TODO");
  });

  it("depois da análise vale a situação da OS", () => {
    expect(repairNoticeKind({ ...base, status: "AWAITING_APPROVAL" })).toBe("QUOTE");
    for (const status of ["APPROVED", "IN_REPAIR", "AWAITING_PART"] as const) {
      expect(repairNoticeKind({ ...base, total: 0, text: "orçamento", status })).toBe("TODO");
    }
    for (const status of ["READY", "DELIVERED", "CANCELLED"] as const) {
      expect(repairNoticeKind({ ...base, status })).toBe("DONE");
    }
  });
});
