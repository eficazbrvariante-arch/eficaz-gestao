import { describe, expect, it } from "vitest";
import { restockStatusFor, suggestRestock } from "./restock";

const line = { productId: "p", name: "Cabo", onDisplay: 2, minQuantity: 0, soldInWindow: 0, centralStock: 100 };

describe("suggestRestock", () => {
  it("sem mínimo e sem giro: nada a sugerir", () => {
    expect(suggestRestock([line])).toEqual([]);
  });

  it("estoque mínimo", () => {
    const [s] = suggestRestock([{ ...line, minQuantity: 5 }]);
    expect(s).toMatchObject({ target: 5, suggested: 3 });
    expect(s.reason).toContain("mínimo");
  });

  it("giro de 30 dias projetado para 15 dias", () => {
    // 12 vendidos em 30 dias → 6 em 15 dias; tem 2 → sugere 4.
    expect(suggestRestock([{ ...line, soldInWindow: 12 }])[0]).toMatchObject({ target: 6, suggested: 4 });
  });

  it("desconta o que já foi pedido e respeita o estoque central", () => {
    expect(suggestRestock([{ ...line, minQuantity: 10, pendingRequested: 3 }])[0]).toMatchObject({ suggested: 5 });
    const [limited] = suggestRestock([{ ...line, minQuantity: 10, centralStock: 2 }]);
    expect(limited).toMatchObject({ suggested: 2, limitedByStock: true });
  });

  it("loja sem estoque ainda aparece, para avisar", () => {
    expect(suggestRestock([{ ...line, minQuantity: 10, centralStock: 0 }])[0]).toMatchObject({
      suggested: 0,
      limitedByStock: true,
    });
  });
});

describe("restockStatusFor", () => {
  it("aberto, parcial e atendido", () => {
    expect(restockStatusFor([{ quantity: 5, fulfilledQuantity: 0 }])).toBe("OPEN");
    expect(restockStatusFor([{ quantity: 5, fulfilledQuantity: 2 }])).toBe("PARTIAL");
    expect(
      restockStatusFor([
        { quantity: 5, fulfilledQuantity: 5 },
        { quantity: 1, fulfilledQuantity: 3 },
      ])
    ).toBe("DONE");
  });
});
