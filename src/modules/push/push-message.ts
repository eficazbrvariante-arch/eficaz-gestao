import { formatBRL } from "@/lib/format";

/** O que o Service Worker do painel recebe e mostra (`src/app/api/painel/sw.js`). */
export type PushMessage = {
  title: string;
  body: string;
  /** Tela aberta ao tocar na notificação. */
  url: string;
  /** Uma por acontecimento: repetir o envio substitui, em vez de duplicar. */
  tag: string;
};

const BODY_MAX_LENGTH = 140;

export function orderPushMessage(order: {
  id: string;
  number: number;
  total: number;
  origin: "CHECKOUT" | "WHATSAPP";
}): PushMessage {
  return {
    title: `Pedido novo #${order.number} · ${formatBRL(order.total)}`,
    body: order.origin === "WHATSAPP" ? "Veio pelo botão do WhatsApp. Toque para ver." : "Veio pela loja online. Toque para ver.",
    url: "/pedidos?status=NEW",
    tag: `pedido-${order.id}`,
  };
}

export function pdvNoticePushMessage(
  notice: { id: string; authorName: string; message: string },
  origin: "STORE" | "DISPLAY" | "MOBILE" = "STORE"
): PushMessage {
  const text = `${notice.authorName}: ${notice.message.replace(/\s+/g, " ")}`;
  return {
    title: { STORE: "Aviso do PDV", DISPLAY: "Mensagem de expositor", MOBILE: "Mensagem de motoboy" }[origin],
    body: text.length > BODY_MAX_LENGTH ? `${text.slice(0, BODY_MAX_LENGTH - 1).trimEnd()}…` : text,
    url: "/dashboard",
    tag: `aviso-${notice.id}`,
  };
}
