import { describe, expect, it } from "vitest";
import { pdvNoticeSchema } from "./pdv-notice";

describe("pdvNoticeSchema", () => {
  it.each([
    ["", "Acabou a bobina"],
    ["u1", "   "],
    ["u1", "a".repeat(501)],
  ])("recusa autor %j com esse texto", (authorId, message) => {
    expect(pdvNoticeSchema.safeParse({ authorId, message }).success).toBe(false);
  });

  it("aceita e tira os espaços das pontas", () => {
    expect(pdvNoticeSchema.parse({ authorId: "u1", message: "  Acabou a bobina \n" }).message).toBe("Acabou a bobina");
  });
});
