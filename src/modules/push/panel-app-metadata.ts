import type { Metadata } from "next";

/** Usado no painel e no login: a pessoa pode adicionar à Tela de Início de qualquer um dos dois. */
export const panelAppMetadata: Metadata = {
  manifest: "/api/painel/manifest.webmanifest",
  icons: { icon: "/favicon.ico", apple: "/painel-icone-180.png" },
  appleWebApp: { capable: true, title: "Eficaz", statusBarStyle: "black" },
};
