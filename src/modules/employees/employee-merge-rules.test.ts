import { describe, expect, it } from "vitest";
import { computeUncoveredHours } from "./employee-merge-rules";

const at = (day: string, time: string) => new Date(`2026-10-${day}T${time}:00-03:00`);
const shift = (day: string, from: string, to: string) => [
  { type: "CLOCK_IN" as const, occurredAt: at(day, from) },
  { type: "CLOCK_OUT" as const, occurredAt: at(day, to) },
];
const NOW = new Date("2026-11-01T12:00:00-03:00");

describe("computeUncoveredHours", () => {
  it("nenhum pagamento registrado: nada fica descoberto", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: null },
        { entries: shift("11", "08:00", "12:00"), coveredThrough: null },
      ],
      NOW
    );
    expect(result.totalMinutes).toBe(0);
  });

  it("horas do outro cadastro antes do último pagamento ficam descobertas", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: "2026-10-31" },
        { entries: shift("11", "08:00", "11:00"), coveredThrough: null },
      ],
      NOW
    );
    expect(result.days).toEqual([{ date: "2026-10-11", minutes: 180 }]);
    expect(result.totalMinutes).toBe(180);
  });

  it("horas depois do último pagamento não contam: o pagamento normal já pega", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: "2026-10-15" },
        { entries: shift("20", "08:00", "12:00"), coveredThrough: null },
      ],
      NOW
    );
    expect(result.totalMinutes).toBe(0);
  });

  it("os dois cadastros pagos no dia: nada a acrescentar", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: "2026-10-31" },
        { entries: shift("10", "14:00", "18:00"), coveredThrough: "2026-10-31" },
      ],
      NOW
    );
    expect(result.totalMinutes).toBe(0);
  });

  it("mesmo dia, um pago e outro não: conta só o que passa do já pago", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: "2026-10-31" },
        { entries: shift("10", "10:00", "14:00"), coveredThrough: null },
      ],
      NOW
    );
    // Juntos: 08:00-14:00 = 6h. Já pago: 4h. Falta: 2h, não 4h.
    expect(result.days).toEqual([{ date: "2026-10-10", minutes: 120 }]);
  });

  it("marcação sem saída em dia descoberto vira pendência a corrigir", () => {
    const result = computeUncoveredHours(
      [
        { entries: shift("10", "08:00", "12:00"), coveredThrough: "2026-10-31" },
        { entries: [{ type: "CLOCK_IN" as const, occurredAt: at("11", "08:00") }], coveredThrough: null },
      ],
      NOW
    );
    expect(result.incompleteDays).toEqual(["2026-10-11"]);
    expect(result.totalMinutes).toBe(0);
  });
});
