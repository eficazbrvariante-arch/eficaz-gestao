import Link from "next/link";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import { getNetworkMapPoints } from "@/modules/displays/display-service";
import { PIN_COLORS, type PinColor } from "@/modules/displays/network-map";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { NoDisplayPermission } from "../no-permission";
import { NetworkMap, type MapPoint } from "./network-map";

const ORDER: PinColor[] = ["red", "yellow", "blue", "green"];

export default async function MapaExpositoresPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const all = await getNetworkMapPoints(user.tenantId);
  const located: MapPoint[] = all.flatMap((p) =>
    p.latitude !== null && p.longitude !== null ? [{ ...p, latitude: p.latitude, longitude: p.longitude }] : []
  );
  const missing = all.filter((p) => p.latitude === null || p.longitude === null);
  const count = (color: PinColor) => all.filter((p) => p.color === color).length;
  const attention = all
    .filter((p) => p.color === "red" || p.color === "yellow")
    .sort((a, b) => ORDER.indexOf(a.color) - ORDER.indexOf(b.color) || a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader
        title="Mapa da rede"
        description="Pontos com expositor e possíveis pontos, pela situação de cada um."
        actions={
          <Link
            href="/expositores"
            className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
          >
            Voltar
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        {ORDER.map((color) => (
          <span key={color} className="flex items-center gap-2 text-text-secondary">
            <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: PIN_COLORS[color].hex }} />
            {PIN_COLORS[color].label} ({count(color)})
          </span>
        ))}
      </div>

      <NetworkMap points={located} />
      <p className="mt-2 text-xs text-text-muted">
        Mapa © colaboradores do OpenStreetMap. Os pontos são localizados pelo endereço comercial cadastrado; ajuste o
        pino na ficha do revendedor quando preciso.
      </p>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle>Precisam de atenção</CardTitle>
          {attention.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhum ponto com pendência.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {attention.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link href={`/expositores/revendedores/${p.id}`} className="font-medium text-brand hover:underline">
                      {p.name}
                    </Link>
                    <p className="text-xs text-text-muted">{p.reasons.join(" · ")}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-text-secondary">
                    {p.pendingTransfer > 0 && <>pendente {formatBRL(p.pendingTransfer)}</>}
                    <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: PIN_COLORS[p.color].hex }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardTitle>Sem localização ({missing.length})</CardTitle>
          {missing.length === 0 ? (
            <p className="text-sm text-text-muted">Todos os pontos estão no mapa.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {missing.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="text-foreground">{p.name}</span>
                    <span className="block text-xs text-text-muted">{p.address || "sem endereço cadastrado"}</span>
                  </span>
                  <Link
                    href={`/expositores/revendedores/${p.id}`}
                    className="shrink-0 text-sm font-medium text-brand hover:underline"
                  >
                    Localizar →
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
