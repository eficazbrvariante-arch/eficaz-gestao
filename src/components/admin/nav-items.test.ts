import { describe, expect, it } from "vitest";
import { activeNavHref, NAV_ITEMS, navGroupsForRole, navItemsForRole } from "./nav-items";

const ROLES = ["ADMIN", "MANAGER", "SELLER", "STOCKIST", "STOCK_COLLABORATOR"] as const;

describe("activeNavHref", () => {
  it.each([
    ["/vendas", "/vendas"],
    ["/vendas/abc123", "/vendas"],
    ["/vendas/buscar", "/vendas/buscar"],
    ["/ponto/painel", "/ponto/painel"],
    ["/colaboradores/ranking-comissao/configuracoes", "/colaboradores/ranking-comissao"],
    ["/colaboradores/u1/comissao", "/colaboradores"],
    ["/rota-sem-menu", null],
  ])("%s marca só %s", (pathname, expected) => {
    expect(activeNavHref(NAV_ITEMS, pathname)).toBe(expected);
  });
});

describe("navGroupsForRole", () => {
  it.each(ROLES)("%s: agrupar não perde, repete nem acrescenta item", (role) => {
    const grouped = navGroupsForRole(role).groups.flatMap((g) => g.items.map((i) => i.href));
    expect([...grouped].sort()).toEqual(navItemsForRole(role).map((i) => i.href).sort());
  });

  it("Assistência, Expositores e BR Mobile ficam fixos no fim da parte sempre à vista, nesta ordem", () => {
    const principal = navGroupsForRole("ADMIN").groups[0];
    expect(principal.id).toBe("principal");
    expect(principal.items.slice(-3).map((i) => [i.href, i.tone])).toEqual([
      ["/assistencia-tecnica", "blue"],
      ["/expositores", "yellow"],
      ["/br-mobile", undefined],
    ]);
  });

  it("menu curto fica todo aberto; o do Administrador usa grupos", () => {
    expect(navGroupsForRole("SELLER").flat).toBe(true);
    expect(navGroupsForRole("STOCKIST").flat).toBe(true);
    expect(navGroupsForRole("ADMIN").flat).toBe(false);
  });
});
