import { describe, it, expect, vi } from "vitest";
import { geocodeAddress, geocodeQuery, isValidPoint } from "./geocode";

describe("geocodificação do ponto", () => {
  it("só busca com rua e cidade; manda número, estado e país", () => {
    expect(geocodeQuery({ street: "Rua A", city: "" })).toBeNull();
    const q = geocodeQuery({ street: "Rua das Flores", number: "120", city: "Campinas", state: "SP" })!;
    expect(q.get("street")).toBe("120 Rua das Flores");
    expect(q.get("city")).toBe("Campinas");
    expect(q.get("state")).toBe("SP");
    expect(q.get("countrycodes")).toBe("br");
  });

  it("aceita só coordenadas no Brasil", () => {
    expect(isValidPoint(-22.9, -47.06)).toBe(true);
    expect(isValidPoint(40.7, -74)).toBe(false);
    expect(isValidPoint(Number.NaN, -47)).toBe(false);
  });

  it("usa User-Agent genérico e devolve o primeiro resultado; falha vira null", async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify([{ lat: "-22.9", lon: "-47.06" }])));
    const point = await geocodeAddress({ street: "Rua X", city: "Campinas" }, ok as unknown as typeof fetch);
    expect(point).toEqual({ latitude: -22.9, longitude: -47.06 });
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["User-Agent"]).toMatch(/^EficazGestao/);

    const down = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await geocodeAddress({ street: "Rua X", city: "Campinas" }, down as unknown as typeof fetch)).toBeNull();
    const empty = vi.fn(async () => new Response("[]"));
    expect(await geocodeAddress({ street: "Rua X", city: "Campinas" }, empty as unknown as typeof fetch)).toBeNull();
  });
});
