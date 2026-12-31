import Link from "next/link";
import { ChevronRight, CirclePause, Handshake, Hourglass, MapPin, MessageCircle, Plus, Sparkles, Store, UserCheck, UserX, Users, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays } from "@/lib/permissions";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { clsx } from "@/lib/clsx";
import { NoDisplayPermission } from "../no-permission";
import { BackLink } from "../section-ui";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "../labels";

type Status = keyof typeof RESELLER_STATUS_LABELS;

const STATUS_LOOK: Record<Status, { icon: LucideIcon; ink: string }> = {
  PROSPECT: { icon: Sparkles, ink: "text-sky-300" },
  NEGOTIATING: { icon: Handshake, ink: "text-amber-300" },
  ACTIVE: { icon: UserCheck, ink: "text-green-300" },
  SUSPENDED: { icon: CirclePause, ink: "text-red-300" },
  CLOSING: { icon: Hourglass, ink: "text-amber-300" },
  INACTIVE: { icon: UserX, ink: "text-text-secondary" },
};

export default async function RevendedoresPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const { status: rawStatus } = await searchParams;
  const status = rawStatus && rawStatus in RESELLER_STATUS_LABELS ? (rawStatus as Status) : null;

  const all = await prisma.reseller.findMany({
    where: { tenantId: user.tenantId, channel: "DISPLAY" },
    include: { _count: { select: { displays: true } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
  const resellers = status ? all.filter((r) => r.status === status) : all;

  const tabs: { key: Status | null; label: string; count: number; icon: LucideIcon; ink: string }[] = [
    { key: null, label: "Todos", count: all.length, icon: Users, ink: "text-brand" },
    ...(Object.keys(RESELLER_STATUS_LABELS) as Status[]).map((key) => ({
      key,
      label: RESELLER_STATUS_LABELS[key],
      count: all.filter((r) => r.status === key).length,
      ...STATUS_LOOK[key],
    })),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Revendedores"
        description="Mercados e pessoas que revendem seus produtos — do primeiro contato ao expositor instalado."
        actions={
          <>
            <BackLink>Expositores</BackLink>
            <Link
              href="/expositores/revendedores/novo"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Novo revendedor
            </Link>
          </>
        }
      />

      <nav aria-label="Filtrar por situação" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
        {tabs.map(({ key, label, count, icon: Icon, ink }) => {
          const active = key === status;
          return (
            <Link
              key={label}
              href={key ? `/expositores/revendedores?status=${key}` : "/expositores/revendedores"}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "flex min-h-14 items-center gap-2.5 rounded-xl border px-3 py-2",
                key === null && "col-span-2 sm:col-span-1",
                active
                  ? "border-brand bg-brand/15"
                  : "border-border bg-surface-elevated hover:border-border-active hover:bg-surface-hover"
              )}
            >
              <Icon aria-hidden="true" className={clsx("h-5 w-5 shrink-0", ink)} />
              <span className="text-2xl font-bold tabular-nums text-foreground">{count}</span>
              <span className={clsx("min-w-0 text-xs leading-tight text-foreground", active && "font-bold")}>{label}</span>
            </Link>
          );
        })}
      </nav>

      {resellers.length === 0 ? (
        <Card>
          <p className="text-sm text-text-secondary">
            Nenhum revendedor {status ? "nesta situação" : "cadastrado ainda"}.
          </p>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {resellers.map((r) => (
            <li key={r.id} className="flex flex-col rounded-xl border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lg font-bold text-foreground">{r.name}</p>
                  <p className="text-sm text-text-secondary">{r.contactName ?? "Sem responsável cadastrado"}</p>
                </div>
                <Badge variant={RESELLER_STATUS_BADGE[r.status]}>{RESELLER_STATUS_LABELS[r.status]}</Badge>
              </div>

              <dl className="mb-4 mt-3 grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg bg-surface-elevated px-3 py-2">
                  <dt className="flex items-center gap-1 text-xs text-text-secondary">
                    <Store aria-hidden="true" className="h-3.5 w-3.5" />
                    Expositores
                  </dt>
                  <dd className="font-bold tabular-nums text-foreground">{r._count.displays}</dd>
                </div>
                <div className="rounded-lg bg-surface-elevated px-3 py-2">
                  <dt className="flex items-center gap-1 text-xs text-text-secondary">
                    <MapPin aria-hidden="true" className="h-3.5 w-3.5" />
                    Cidade
                  </dt>
                  <dd className="font-bold text-foreground">{r.addressCity ?? "—"}</dd>
                </div>
              </dl>

              <div className="mt-auto flex items-center justify-between gap-3">
                {r.phone ? (
                  <a
                    href={buildWhatsappLink(r.phone, `Olá ${r.contactName ?? ""}, tudo bem?`.trim())}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Chamar ${r.name} no WhatsApp: ${r.phone}`}
                    className="inline-flex min-h-11 min-w-0 items-center gap-2 text-sm font-medium text-foreground underline"
                  >
                    <MessageCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-brand" />
                    {r.phone}
                  </a>
                ) : (
                  <span className="text-sm text-text-secondary">Sem telefone</span>
                )}
                <Link
                  href={`/expositores/revendedores/${r.id}`}
                  aria-label={`Abrir ${r.name}`}
                  className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
                >
                  Abrir
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
