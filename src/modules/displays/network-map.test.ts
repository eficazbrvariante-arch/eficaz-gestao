import { describe, it, expect } from "vitest";
import { pinColor } from "./network-map";

const regular = {
  status: "ACTIVE" as const,
  overdue: false,
  overLimit: false,
  restockSuggested: false,
  hasDisplays: true,
  daysSinceVisit: 3,
};

describe("cor do ponto no mapa", () => {
  it("negociação é azul, mesmo com outras pendências", () => {
    expect(pinColor({ ...regular, status: "NEGOTIATING", overdue: true }).color).toBe("blue");
    expect(pinColor({ ...regular, status: "PROSPECT" }).color).toBe("blue");
  });

  it("financeiro vence a reposição", () => {
    const r = pinColor({ ...regular, overdue: true, restockSuggested: true });
    expect(r).toEqual({ color: "red", reasons: ["acerto vencido"] });
    expect(pinColor({ ...regular, overLimit: true }).color).toBe("red");
  });

  it("amarelo por reposição ou visita atrasada", () => {
    expect(pinColor({ ...regular, restockSuggested: true }).color).toBe("yellow");
    expect(pinColor({ ...regular, daysSinceVisit: 15 }).reasons).toEqual(["15 dias sem visita"]);
    expect(pinColor({ ...regular, daysSinceVisit: null }).color).toBe("yellow");
    // Sem expositor não há visita a cobrar.
    expect(pinColor({ ...regular, hasDisplays: false, daysSinceVisit: null }).color).toBe("green");
  });

  it("verde quando está tudo em dia", () => {
    expect(pinColor(regular)).toEqual({ color: "green", reasons: ["regular"] });
  });
});
