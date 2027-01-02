import { describe, expect, it } from "vitest";
import { isPushServiceUrl } from "@/lib/validations/push-subscription";
import { orderPushMessage, pdvNoticePushMessage } from "./push-message";

describe("isPushServiceUrl", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("aceita %s", (url) => expect(isPushServiceUrl(url)).toBe(true));

  it.each([
    "http://fcm.googleapis.com/abc",
    "https://localhost/abc",
    "https://169.254.169.254/latest",
    "https://fcm.googleapis.com.site-falso.com/abc",
    "https://falsopush.apple.com/abc",
    "https://fcm.googleapis.com:8080/abc",
    "não é endereço",
  ])("recusa %s", (url) => expect(isPushServiceUrl(url)).toBe(false));
});

describe("mensagens", () => {
  it("pedido leva número, valor e a tela de pedidos novos", () => {
    const message = orderPushMessage({ id: "p1", number: 125, total: 89.9, origin: "CHECKOUT" });
    expect(message.title.replace(/\s/g, " ")).toBe("Pedido novo #125 · R$ 89,90");
    expect(message).toMatchObject({ url: "/pedidos?status=NEW", tag: "pedido-p1" });
  });

  it("mensagem de expositor e de motoboy se identifica no título", () => {
    const notice = { id: "a1", authorName: "Banca do Zé", message: "Acabou o cabo" };
    expect(pdvNoticePushMessage(notice).title).toBe("Aviso do PDV");
    expect(pdvNoticePushMessage(notice, "MOBILE").title).toBe("Mensagem de motoboy");
    expect(pdvNoticePushMessage(notice, "DISPLAY")).toMatchObject({
      title: "Mensagem de expositor",
      body: "Banca do Zé: Acabou o cabo",
    });
  });

  it("aviso leva o nome, em uma linha, e corta texto longo", () => {
    expect(pdvNoticePushMessage({ id: "a1", authorName: "Maria", message: "Acabou\na bobina" }).body).toBe(
      "Maria: Acabou a bobina"
    );
    const long = pdvNoticePushMessage({ id: "a1", authorName: "Maria", message: "a".repeat(500) }).body;
    expect(long).toHaveLength(140);
    expect(long.endsWith("…")).toBe(true);
  });
});
