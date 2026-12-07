import { describe, expect, it } from "vitest";
import { allocateMissing, occurrenceCharge, summarizeOccurrences, type OccurrenceLine, type OccurrenceType } from "./occurrences";

const base = { unitPrice: 20, transferPrice: 9, costPrice: 6 };

describe("occurrenceCharge", () => {
  it("venda não registrada cobra o preço de venda", () => {
    expect(occurrenceCharge({ ...base, type: "UNREGISTERED_SALE", quantity: 2 })).toEqual({
      charged: 40,
      absorbed: 0,
      chargedToReseller: true,
    });
  });

  it("perda cobrada do representante usa o repasse; absorvida usa o custo", () => {
    expect(occurrenceCharge({ ...base, type: "THEFT", quantity: 3, chargeReseller: true })).toMatchObject({
      charged: 27,
      absorbed: 0,
    });
    expect(occurrenceCharge({ ...base, type: "DAMAGED", quantity: 3, chargeReseller: false })).toMatchObject({
      charged: 0,
      absorbed: 18,
    });
  });

  it("devolução não cobra nem gera perda", () => {
    expect(occurrenceCharge({ ...base, type: "RETURNED", quantity: 5, chargeReseller: true })).toMatchObject({
      charged: 0,
      absorbed: 0,
    });
  });
});

describe("allocateMissing", () => {
  const fallback = (quantity: number): { type: OccurrenceType; quantity: number } => ({ type: "UNREGISTERED_SALE", quantity });

  it("o que não foi explicado vira venda não registrada", () => {
    const r = allocateMissing(5, [{ type: "LOST" as const, quantity: 2 }], fallback);
    expect(r).toEqual({ ok: true, lines: [{ type: "LOST", quantity: 2 }, { type: "UNREGISTERED_SALE", quantity: 3 }] });
  });

  it("explicar mais do que faltou é erro", () => {
    expect(allocateMissing(1, [{ type: "THEFT" as const, quantity: 2 }], fallback)).toEqual({ ok: false, explained: 2 });
  });

  it("sem falta e sem ocorrência: nada", () => {
    expect(allocateMissing(0, [], fallback)).toEqual({ ok: true, lines: [] });
  });
});

describe("summarizeOccurrences", () => {
  it("separa venda não registrada, perdas cobradas/absorvidas e devoluções", () => {
    const lines: OccurrenceLine[] = [
      { ...base, type: "UNREGISTERED_SALE", quantity: 1 },
      { ...base, type: "LOST", quantity: 1, chargeReseller: true },
      { ...base, type: "DAMAGED", quantity: 2 },
      { ...base, type: "RETURNED", quantity: 4 },
    ];
    expect(summarizeOccurrences(lines)).toEqual({
      unregisteredUnits: 1,
      unregisteredAmount: 20,
      lossesCharged: 9,
      lossesAbsorbed: 12,
      returnedUnits: 4,
    });
  });
});
