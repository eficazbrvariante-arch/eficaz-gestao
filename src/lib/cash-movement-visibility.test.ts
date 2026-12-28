import { describe, expect, it } from "vitest";
import { visibleCashMovements } from "./cash-movement-visibility";

const admin = { role: "ADMIN" } as const;
const seller = { role: "SELLER" } as const;

const movements = [
  { id: "admin-registrada-pelo-vendedor", type: "WITHDRAWAL", user: seller, performedBy: admin },
  { id: "vendedor", type: "WITHDRAWAL", user: seller, performedBy: seller },
  { id: "vendedor-registrada-pelo-admin", type: "WITHDRAWAL", user: admin, performedBy: seller },
  { id: "antiga-admin", type: "WITHDRAWAL", user: admin, performedBy: null },
  { id: "antiga-vendedor", type: "WITHDRAWAL", user: seller, performedBy: null },
  { id: "suprimento-admin", type: "SUPPLY", user: admin, performedBy: admin },
] as const;

describe("visibleCashMovements", () => {
  it("esconde do vendedor e do gerente só as sangrias feitas pelo Administrador", () => {
    for (const role of ["SELLER", "MANAGER"] as const) {
      expect(visibleCashMovements([...movements], role).map((m) => m.id)).toEqual([
        "vendedor",
        "vendedor-registrada-pelo-admin",
        "antiga-vendedor",
        "suprimento-admin",
      ]);
    }
  });

  it("mostra tudo para o Administrador", () => {
    expect(visibleCashMovements([...movements], "ADMIN")).toHaveLength(movements.length);
  });
});
