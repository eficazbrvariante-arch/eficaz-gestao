import Link from "next/link";
import { requireUser } from "@/lib/session";
import { formatCommissionRule, resellerGeneralRule } from "@/modules/displays/commission";
import { prisma } from "@/lib/prisma";
import { canManageDisplays } from "@/lib/permissions";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { clsx } from "@/lib/clsx";
import { NoDisplayPermission } from "../no-permission";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "../labels";

type Status = keyof typeof RESELLER_STATUS_LABELS;

export default async function RevendedoresPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const { status: rawStatus } = await searchParams;
  const status = rawStatus && rawStatus in RESELLER_STATUS_LABELS ? (rawStatus as Status) : null;

  const resellers = await prisma.reseller.findMany({
    where: { tenantId: user.tenantId, ...(status && { status }) },
    include: { _count: { select: { displays: true } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });

  const tabs: { key: Status | null; label: string }[] = [
    { key: null, label: "Todos" },
    ...(Object.keys(RESELLER_STATUS_LABELS) as Status[]).map((key) => ({
      key,
      label: RESELLER_STATUS_LABELS[key],
    })),
  ];

  return (
    <div>
      <PageHeader
        title="Revendedores"
        description="Mercados e pessoas que revendem seus produtos — do primeiro contato ao expositor instalado."
        actions={
          <>
            <Link
              href="/expositores"
              className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              Expositores
            </Link>
            <Link
              href="/expositores/revendedores/novo"
              className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-brand-contrast hover:bg-brand-hover"
            >
              Novo revendedor
            </Link>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {tabs.map((tab) => (
          <Link
            key={tab.label}
            href={tab.key ? `/expositores/revendedores?status=${tab.key}` : "/expositores/revendedores"}
            className={clsx(
              "rounded-full border px-3 py-1",
              tab.key === status
                ? "border-brand bg-brand/10 font-medium text-brand"
                : "border-border bg-surface text-text-secondary hover:bg-surface-hover"
            )}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-text-muted">
            <tr>
              <th className="px-4 py-3 font-medium">Nome</th>
              <th className="px-4 py-3 font-medium">Responsável</th>
              <th className="px-4 py-3 font-medium">Contato</th>
              <th className="px-4 py-3 font-medium">Cidade</th>
              <th className="px-4 py-3 text-right font-medium">Comissão</th>
              <th className="px-4 py-3 text-right font-medium">Expositores</th>
              <th className="px-4 py-3 font-medium">Situação</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {resellers.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 font-medium text-foreground">{r.name}</td>
                <td className="px-4 py-3 text-text-secondary">{r.contactName ?? "—"}</td>
                <td className="px-4 py-3 text-text-secondary">
                  {r.phone ? (
                    <a
                      href={buildWhatsappLink(r.phone, `Olá ${r.contactName ?? ""}, tudo bem?`.trim())}
                      target="_blank"
                      rel="noreferrer"
                      className="text-brand hover:underline"
                    >
                      {r.phone}
                    </a>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-3 text-text-secondary">{r.addressCity ?? "—"}</td>
                <td className="px-4 py-3 text-right text-text-secondary">
                  {formatCommissionRule(resellerGeneralRule(r))}
                </td>
                <td className="px-4 py-3 text-right text-text-secondary">{r._count.displays}</td>
                <td className="px-4 py-3">
                  <Badge variant={RESELLER_STATUS_BADGE[r.status]}>{RESELLER_STATUS_LABELS[r.status]}</Badge>
                </td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/expositores/revendedores/${r.id}`}
                    className="text-sm font-medium text-brand hover:underline"
                  >
                    Abrir
                  </Link>
                </td>
              </tr>
            ))}
            {resellers.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-text-muted">
                  Nenhum revendedor {status ? "nesta situação" : "cadastrado ainda"}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
