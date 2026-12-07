/**
 * Geocodificação do endereço comercial do ponto pelo Nominatim
 * (OpenStreetMap). Regras da política de uso: User-Agent identificando o
 * sistema (genérico, sem dados de cliente), no máximo 1 requisição por
 * segundo e nada em massa — só quando o endereço é salvo ou quando alguém
 * pede "buscar de novo". O pino pode ser ajustado à mão depois.
 */

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "EficazGestao/1.0 (mapa de pontos de expositores)";
const MIN_INTERVAL_MS = 1100;
const TIMEOUT_MS = 6000;

export type AddressParts = {
  street?: string | null;
  number?: string | null;
  city?: string | null;
  state?: string | null;
};

export type GeoPoint = { latitude: number; longitude: number };

/** Monta a busca estruturada; sem rua e cidade não dá para achar o ponto. */
export function geocodeQuery(address: AddressParts) {
  const street = address.street?.trim();
  const city = address.city?.trim();
  if (!street || !city) return null;
  const params = new URLSearchParams({
    format: "jsonv2",
    limit: "1",
    countrycodes: "br",
    street: [address.number?.trim(), street].filter(Boolean).join(" "),
    city,
  });
  if (address.state?.trim()) params.set("state", address.state.trim());
  return params;
}

/** Coordenada válida dentro (com folga) do território brasileiro. */
export function isValidPoint(latitude: number, longitude: number) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -34.5 &&
    latitude <= 6 &&
    longitude >= -74.5 &&
    longitude <= -28
  );
}

// Fila simples: uma requisição por vez, com intervalo mínimo entre elas.
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;

function throttled<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCall = Date.now();
    return task();
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Devolve o ponto ou null (endereço incompleto, não achado ou serviço fora). */
export async function geocodeAddress(address: AddressParts, fetchImpl: typeof fetch = fetch): Promise<GeoPoint | null> {
  const params = geocodeQuery(address);
  if (!params) return null;
  return throttled(async () => {
    try {
      const response = await fetchImpl(`${NOMINATIM_URL}?${params.toString()}`, {
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "pt-BR" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { lat?: string; lon?: string }[];
      const first = data[0];
      if (!first?.lat || !first?.lon) return null;
      const point = { latitude: Number(first.lat), longitude: Number(first.lon) };
      return isValidPoint(point.latitude, point.longitude) ? point : null;
    } catch {
      return null;
    }
  });
}
