import { describe, expect, it } from "vitest";
import { ACCENTED, PLAIN, normalizeText, parseSaleSearch } from "./sale-search";

describe("parseSaleSearch", () => {
  it.each([undefined, "", "   "])("vazio (%j) não é busca", (raw) => expect(parseSaleSearch(raw)).toBeNull());

  it.each([["11703", false], ["#11703", false], ["nº 11703", false], ["OS 11703", true], ["os #011703", true]])(
    "%s é número",
    (raw, onlyOs) => expect(parseSaleSearch(raw)).toEqual({ kind: "number", number: 11703, onlyOs })
  );

  it.each([["50,00", "50.00"], ["R$ 50", "50.00"], ["1.250,5", "1250.50"], ["r$1.250", "1250.00"]])(
    "%s é valor",
    (raw, amount) => expect(parseSaleSearch(raw)).toEqual({ kind: "amount", amount })
  );

  it.each([["(11) 98765-4321", "11987654321"], ["+55 11 98765-4321", "11987654321"], ["529.982.247-25", "52998224725"], ["55987654321", "55987654321"]])(
    "%s é telefone ou documento",
    (raw, digits) => expect(parseSaleSearch(raw)).toEqual({ kind: "digits", digits })
  );

  it("o resto são palavras, sem acento", () => {
    expect(parseSaleSearch(" Película  iPhone 11 ")).toEqual({ kind: "words", words: ["pelicula", "iphone", "11"] });
  });

  it("a lista de acentos do banco dá o mesmo resultado do código", () => {
    expect(ACCENTED.length).toBe(PLAIN.length);
    expect(normalizeText(ACCENTED)).toBe(PLAIN);
  });
});
