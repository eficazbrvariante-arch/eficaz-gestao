/**
 * Mensagens dos PDVs: cada expositor só vê a própria conversa, o PDV da loja não
 * vê a dos expositores e o Administrador vê todas. Banco `dev-local`, fixture própria.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  changePdvNoticeReply,
  createPdvNotice,
  createResellerPdvNotice,
  getPdvNoticesOverview,
  listRecentPdvNotices,
  listResellerPdvNotices,
  replyToPdvNotice,
} from "./pdv-notice-service";

const SUBDOMAIN = "qa-pdv-notices-test";
let tenantId: string;
let a: { tenantId: string; resellerId: string; name: string };
let b: typeof a;
let moto: typeof a;

const texts = (rows: { message: string }[]) => rows.map((row) => row.message);

beforeAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
  tenantId = (
    await prisma.tenant.create({ data: { name: "QA Avisos", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` } })
  ).id;
  const user = await prisma.user.create({
    data: { tenantId, name: "Vendedor QA", email: `v@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "SELLER" },
  });
  const make = async (name: string, channel: "DISPLAY" | "MOBILE" = "DISPLAY") => ({
    tenantId,
    resellerId: (await prisma.reseller.create({ data: { tenantId, name, status: "ACTIVE", channel } })).id,
    name,
  });
  a = await make("Ponto A");
  b = await make("Ponto B");
  moto = await make("Motoboy C", "MOBILE");
  await createPdvNotice(tenantId, { id: user.id, name: user.name }, { authorId: user.id, message: "da loja" }, new Uint8Array([0xff, 0xd8, 1]));
  await createResellerPdvNotice(a, "do ponto A");
  await createResellerPdvNotice(b, "do ponto B");
  await createResellerPdvNotice(moto, "do motoboy C");
}, 60_000);

afterAll(async () => {
  await prisma.tenant.deleteMany({ where: { subdomain: SUBDOMAIN } });
});

describe("mensagens dos PDVs", () => {
  it("cada PDV só vê a própria conversa", async () => {
    expect(texts(await listResellerPdvNotices(tenantId, a.resellerId))).toEqual(["do ponto A"]);
    expect(texts(await listResellerPdvNotices(tenantId, b.resellerId))).toEqual(["do ponto B"]);
    expect(texts(await listResellerPdvNotices(tenantId, moto.resellerId, "MOBILE"))).toEqual(["do motoboy C"]);
    expect(texts(await listRecentPdvNotices(tenantId))).toEqual(["da loja"]);
  });

  it("o Administrador vê todas, com a origem", async () => {
    const { unread, unreadCount, unreadByOrigin } = await getPdvNoticesOverview(tenantId);
    expect(unreadCount).toBe(4);
    expect(unreadByOrigin).toEqual({ STORE: 1, DISPLAY: 2, MOBILE: 1 });
    expect(unread.map((n) => [n.message, n.origin, n.authorName])).toEqual(
      expect.arrayContaining([
        ["da loja", "STORE", "Vendedor QA"],
        ["do ponto A", "DISPLAY", "Ponto A"],
        ["do ponto B", "DISPLAY", "Ponto B"],
        ["do motoboy C", "MOBILE", "Motoboy C"],
      ])
    );
  });

  it("a resposta chega só a quem perguntou e sai de falta responder", async () => {
    const [notice] = await listResellerPdvNotices(tenantId, a.resellerId);
    expect(await replyToPdvNotice(tenantId, "Admin", { noticeId: notice.id, reply: "resposta A" })).toEqual({ ok: true });

    expect((await listResellerPdvNotices(tenantId, a.resellerId))[0].reply?.text).toBe("resposta A");
    expect((await listResellerPdvNotices(tenantId, b.resellerId))[0].reply).toBeNull();
    expect((await listRecentPdvNotices(tenantId)).some((n) => n.reply)).toBe(false);
    const overview = await getPdvNoticesOverview(tenantId);
    expect(texts(overview.unread)).not.toContain("do ponto A");
    expect(texts(overview.read)).toEqual(["do ponto A"]);
  });

  it("corrige e exclui a resposta, sem mexer na mensagem nem em outra empresa", async () => {
    const [notice] = await listResellerPdvNotices(tenantId, a.resellerId);
    const reply = async () => (await listResellerPdvNotices(tenantId, a.resellerId))[0].reply?.text ?? null;

    expect((await changePdvNoticeReply("outra-empresa", notice.id, "invasão")).ok).toBe(false);
    expect(await changePdvNoticeReply(tenantId, notice.id, "corrigida")).toEqual({
      ok: true,
      previous: "resposta A",
      authorName: "Ponto A",
    });
    expect(await reply()).toBe("corrigida");

    expect((await changePdvNoticeReply(tenantId, notice.id, null)).ok).toBe(true);
    expect(await reply()).toBeNull();
    expect((await listResellerPdvNotices(tenantId, a.resellerId))[0]).toMatchObject({ message: "do ponto A", read: true });
    expect((await changePdvNoticeReply(tenantId, notice.id, "tarde demais")).ok).toBe(false);

    // Depois de excluir, dá para responder de novo.
    expect(await replyToPdvNotice(tenantId, "Admin", { noticeId: notice.id, reply: "nova" })).toEqual({ ok: true });
  });
});
