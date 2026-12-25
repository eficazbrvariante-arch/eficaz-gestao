import { describe, expect, it } from "vitest";
import { canApplyInBulk } from "./bulk-order-actions";

describe("canApplyInBulk", () => {
  it.each([
    ["NEW", "CONFIRMED", true],
    ["NEW", "COMPLETED", true],
    ["SHIPPED", "CANCELLED", true],
    ["SHIPPED", "CONFIRMED", false],
    ["CONFIRMED", "CONFIRMED", false],
    ["COMPLETED", "CANCELLED", false],
    ["CANCELLED", "CONFIRMED", false],
    ["CANCELLED", "CANCELLED", false],
  ] as const)("%s → %s: %s", (from, to, expected) => {
    expect(canApplyInBulk(from, to)).toBe(expected);
  });
});
