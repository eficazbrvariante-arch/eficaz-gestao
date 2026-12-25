import { describe, expect, it } from "vitest";
import { waitingLabel } from "./waiting-label";

const now = new Date("2026-12-25T20:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe("waitingLabel", () => {
  it.each([
    [0, "agora"],
    [-5, "agora"],
    [59, "59 min"],
    [60, "1 h"],
    [23 * 60 + 59, "23 h"],
    [24 * 60, "1 dia"],
    [72 * 60, "3 dias"],
  ])("%s min → %s", (minutes, expected) => {
    expect(waitingLabel(ago(minutes), now)).toBe(expected);
  });
});
