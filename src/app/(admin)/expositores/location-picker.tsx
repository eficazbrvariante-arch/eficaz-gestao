"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Map as LeafletMap, Marker } from "leaflet";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { geocodeResellerAction, setResellerLocationAction } from "./actions";
import { useEditPanel } from "./edit-panel";

/** Centro do Brasil quando o ponto ainda não tem localização. */
const BRAZIL: [number, number] = [-14.2, -51.9];
export const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/**
 * Pino do ponto na ficha do revendedor: arrastar (ou clicar no mapa) e
 * salvar; ou buscar de novo pelo endereço cadastrado.
 */
export function LocationPicker({
  resellerId,
  latitude,
  longitude,
  hasAddress,
}: {
  resellerId: string;
  latitude: number | null;
  longitude: number | null;
  hasAddress: boolean;
}) {
  const router = useRouter();
  const panelSaved = useEditPanel();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const [draft, setDraft] = useState<{ latitude: number; longitude: number } | null>(null);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !containerRef.current || mapRef.current) return;
      const start: [number, number] = latitude !== null && longitude !== null ? [latitude, longitude] : BRAZIL;
      const map = L.map(containerRef.current).setView(start, latitude !== null ? 16 : 4);
      L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map);
      const icon = L.divIcon({
        className: "",
        html: '<div style="width:22px;height:22px;border-radius:50%;background:#16a34a;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const place = (lat: number, lng: number) => {
        if (markerRef.current) markerRef.current.setLatLng([lat, lng]);
        else {
          markerRef.current = L.marker([lat, lng], { draggable: true, icon }).addTo(map);
          markerRef.current.on("dragend", () => {
            const p = markerRef.current!.getLatLng();
            setDraft({ latitude: p.lat, longitude: p.lng });
          });
        }
      };
      if (latitude !== null && longitude !== null) place(latitude, longitude);
      map.on("click", (e) => {
        place(e.latlng.lat, e.latlng.lng);
        setDraft({ latitude: e.latlng.lat, longitude: e.latlng.lng });
      });
      mapRef.current = map;
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [latitude, longitude]);

  function save() {
    if (!draft) return;
    setFeedback({});
    startTransition(async () => {
      const result = await setResellerLocationAction(resellerId, draft);
      setFeedback(result);
      if (result.success) {
        setDraft(null);
        panelSaved?.({ message: result.success });
        router.refresh();
      }
    });
  }

  function lookup() {
    setFeedback({});
    startTransition(async () => {
      const result = await geocodeResellerAction(resellerId);
      setFeedback(result);
      if (result.success) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <div ref={containerRef} className="relative z-0 mb-3 h-[45vh] min-h-72 w-full overflow-hidden rounded-lg border border-border" />
      <p className="mb-3 text-xs text-text-secondary">
        {latitude === null
          ? "Ponto ainda sem localização. Busque pelo endereço ou clique no mapa onde fica o ponto."
          : "Arraste o pino (ou clique no mapa) para ajustar e salve."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="brand" fullWidth={false} onClick={save} disabled={!draft || isPending}>
          {isPending && draft ? "Salvando..." : "Salvar posição do pino"}
        </Button>
        {hasAddress && (
          <Button type="button" variant="secondary" fullWidth={false} onClick={lookup} disabled={isPending}>
            Buscar pelo endereço
          </Button>
        )}
      </div>
    </div>
  );
}
