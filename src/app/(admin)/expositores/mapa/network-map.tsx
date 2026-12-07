"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Map as LeafletMap } from "leaflet";
import { formatBRL } from "@/lib/format";
import { PIN_COLORS, type PinColor } from "@/modules/displays/network-map";
import { TILE_ATTRIBUTION, TILE_URL } from "../location-picker";

export type MapPoint = {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  color: PinColor;
  reasons: string[];
  displays: { id: string; code: string }[];
  sales30d: number;
  salesCount30d: number;
  stockUnits: number;
  stockValue: number;
  pendingTransfer: number;
  suggestedUnits: number;
  lastVisit: string | null;
};

/** Popup montado com nós de texto (nada de HTML vindo do banco). */
function popupFor(p: MapPoint) {
  const root = document.createElement("div");
  root.style.minWidth = "210px";
  const add = (tag: string, text: string, style = "") => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (style) el.setAttribute("style", style);
    root.appendChild(el);
    return el;
  };
  add("strong", p.name, "display:block;font-size:14px");
  if (p.address) add("span", p.address, "display:block;color:#64748b;font-size:12px;margin-bottom:4px");
  add("span", `● ${p.reasons.join(" · ")}`, `display:block;color:${PIN_COLORS[p.color].hex};font-size:12px;margin-bottom:6px`);
  add("span", `Vendas 30 dias: ${formatBRL(p.sales30d)} (${p.salesCount30d})`, "display:block");
  add("span", `Estoque: ${p.stockUnits} un. · ${formatBRL(p.stockValue)}`, "display:block");
  add("span", `Repasse pendente: ${formatBRL(p.pendingTransfer)}`, "display:block");
  if (p.suggestedUnits > 0) add("span", `Reposição sugerida: ${p.suggestedUnits} un.`, "display:block");
  add(
    "span",
    `Última visita: ${p.lastVisit ? new Date(p.lastVisit).toLocaleDateString("pt-BR") : "nenhuma"}`,
    "display:block;margin-bottom:6px"
  );
  const links = document.createElement("div");
  const link = (href: string, text: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    a.setAttribute("style", "margin-right:10px;font-weight:600");
    links.appendChild(a);
  };
  for (const d of p.displays) link(`/expositores/${d.id}`, d.code);
  link(`/expositores/revendedores/${p.id}`, "Ficha");
  root.appendChild(links);
  return root;
}

export function NetworkMap({ points }: { points: MapPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !containerRef.current || mapRef.current) return;
      const map = L.map(containerRef.current).setView([-14.2, -51.9], 4);
      L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map);
      for (const p of points) {
        L.circleMarker([p.latitude, p.longitude], {
          radius: 10,
          color: "#ffffff",
          weight: 2,
          fillColor: PIN_COLORS[p.color].hex,
          fillOpacity: 0.95,
        })
          .bindPopup(() => popupFor(p))
          .bindTooltip(p.name)
          .addTo(map);
      }
      if (points.length > 0) {
        map.fitBounds(L.latLngBounds(points.map((p) => [p.latitude, p.longitude] as [number, number])), {
          padding: [40, 40],
          maxZoom: 15,
        });
      }
      mapRef.current = map;
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [points]);

  return <div ref={containerRef} className="relative z-0 h-[560px] w-full overflow-hidden rounded-xl border border-border" />;
}
