import { describe, expect, it } from "vitest";
import { pdvNoticeReplySchema, pdvNoticeSchema } from "./pdv-notice";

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

describe("pdvNoticeReplySchema", () => {
  it.each(["", "   ", "a".repeat(501)])("recusa resposta vazia ou longa demais", (reply) => {
    expect(pdvNoticeReplySchema.safeParse({ noticeId: "a1", reply }).success).toBe(false);
  });

  it("aceita resposta curta e tira os espaços das pontas", () => {
    expect(pdvNoticeReplySchema.parse({ noticeId: "a1", reply: " Ok \n" }).reply).toBe("Ok");
  });
});
