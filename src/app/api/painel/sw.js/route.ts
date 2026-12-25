/**
 * Service Worker do painel. Só recebe notificação: sem `fetch`, portanto não
 * guarda nem intercepta nenhuma página, venda ou consulta. O da loja pública é
 * outro (`src/app/loja/[subdomain]/sw.js`), com escopo próprio.
 *
 * Fica em `/api` porque o proxy exige login no resto do painel, e o navegador
 * busca este arquivo sozinho para se atualizar.
 */
const SCRIPT = `"use strict";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    // Mensagem ilegível ainda precisa aparecer: o iPhone cancela a permissão
    // de quem recebe e não mostra nada.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "Eficaz Gestão", {
      body: message.body || "Você tem uma novidade no painel.",
      tag: message.tag,
      icon: "/painel-icone-192.png",
      badge: "/painel-badge-96.png",
      vibrate: [200, 100, 200],
      data: { url: message.url || "/dashboard" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/dashboard", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Só reaproveita a janela que já está na tela certa. Trocar a página de
      // outra janela poderia derrubar uma venda aberta no PDV.
      const open = windows.find((client) => {
        const url = new URL(client.url);
        return url.pathname + url.search === target.pathname + target.search;
      });
      if (open) return open.focus();
      return self.clients.openWindow(target.href);
    })()
  );
});
`;

export function GET(): Response {
  return new Response(SCRIPT, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      // O arquivo mora em /api/painel, mas vale para as telas do painel.
      "Service-Worker-Allowed": "/",
    },
  });
}
