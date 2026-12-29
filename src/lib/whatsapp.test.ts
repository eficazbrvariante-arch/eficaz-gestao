import { describe, expect, it } from "vitest";
import { whatsappNumber } from "./whatsapp";

describe("whatsappNumber", () => {
  it.each([
    ["(47) 99999-1234", "5547999991234"],
    ["4733331234", "554733331234"],
    ["+5547999991234", "5547999991234"],
    ["5547999991234", "5547999991234"],
    ["+1 415 555 2671", "14155552671"],
    ["99999-1234", null],
    ["", null],
    [null, null],
  ])("%s → %s", (phone, expected) => {
    expect(whatsappNumber(phone)).toBe(expected);
  });
});
