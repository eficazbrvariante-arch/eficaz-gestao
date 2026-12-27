import Link from "next/link";
import { Bell, ChevronRight, MapPin } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { formatBRL } from "@/lib/format";
import { getNetworkMapPoints } from "@/modules/displays/display-service";
import { PIN_COLORS, type PinColor } from "@/modules/displays/network-map";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { SectionTitle } from "../../dashboard/dashboard-ui";
import { NoDisplayPermission } from "../no-permission";
import { BackLink } from "../section-ui";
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
    <div className="space-y-4">
      <PageHeader
        title="Mapa da rede"
        description="Pontos com expositor e possíveis pontos, pela situação de cada um."
        actions={<BackLink />}
      />

      <ul aria-label="Situação dos pontos" className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {ORDER.map((color) => (
          <li
            key={color}
            className="flex min-h-14 items-center gap-3 rounded-xl border bg-surface-elevated px-3 py-2"
            style={{ borderColor: PIN_COLORS[color].hex }}
          >
            <MapPin aria-hidden="true" className="h-6 w-6 shrink-0" style={{ color: PIN_COLORS[color].hex }} />
            <span className="text-2xl font-bold tabular-nums text-foreground">{count(color)}</span>
            <span className="min-w-0 text-xs leading-tight text-foreground">{PIN_COLORS[color].label}</span>
          </li>
        ))}
      </ul>

      <NetworkMap points={located} />
      <p className=" text-xs text-text-secondary">
        Mapa © colaboradores do OpenStreetMap. Os pontos são localizados pelo endereço comercial cadastrado; ajuste o
        pino na ficha do revendedor quando preciso.
      </p>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <SectionTitle icon={Bell}>Precisam de atenção ({attention.length})</SectionTitle>
          {attention.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum ponto com pendência.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {attention.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link href={`/expositores/revendedores/${p.id}`} className="font-medium text-foreground underline">
                      {p.name}
                    </Link>
                    <p className="text-xs text-text-secondary">{p.reasons.join(" · ")}</p>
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
          <SectionTitle icon={MapPin}>Sem localização ({missing.length})</SectionTitle>
          {missing.length === 0 ? (
            <p className="text-sm text-text-secondary">Todos os pontos estão no mapa.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {missing.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="text-foreground">{p.name}</span>
                    <span className="block text-xs text-text-secondary">{p.address || "sem endereço cadastrado"}</span>
                  </span>
                  <Link
                    href={`/expositores/revendedores/${p.id}`}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:bg-surface-hover"
                  >
                    Localizar
                    <ChevronRight aria-hidden="true" className="h-4 w-4" />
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
