import type { MetadataRoute } from "next";

/** Deixa o painel virar ícone na Tela de Início (no iPhone, exigência para notificar). */
export function GET(): Response {
  const manifest: MetadataRoute.Manifest = {
    id: "/dashboard",
    name: "Eficaz Gestão",
    short_name: "Eficaz",
    description: "Painel de gestão e PDV",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#0a0f0d",
    theme_color: "#0a0f0d",
    lang: "pt-BR",
    dir: "ltr",
    icons: [
      { src: "/painel-icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/painel-icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/painel-icone-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
  });
}
