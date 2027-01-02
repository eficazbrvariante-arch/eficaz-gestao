import Link from "next/link";
import { AlertTriangle, ChevronDown, ChevronRight, CircleAlert, CircleCheck } from "lucide-react";
import { clsx } from "@/lib/clsx";

export type DashboardAlert = {
  key: string;
  /** `danger` = já está errado (vencido, esgotado); `warning` = precisa de uma ação. */
  tone: "danger" | "warning";
  title: string;
  detail?: string;
  /** Ausente quando o perfil não pode abrir a tela de destino. */
  href?: string;
  linkLabel?: string;
  /** Com itens, a linha abre a lista aqui mesmo, sem trocar de página. */
  items?: { key: string; label: string; value: string }[];
  footer?: string;
};

const TONE = {
  danger: { box: "border-danger/40 bg-danger/10", icon: "text-danger", Icon: CircleAlert, label: "Urgente" },
  warning: {
    box: "border-warning/40 bg-warning/10",
    icon: "text-warning",
    Icon: AlertTriangle,
    label: "Atenção",
  },
} as const;

function AlertText({ alert }: { alert: DashboardAlert }) {
  const { Icon, icon, label } = TONE[alert.tone];
  return (
    <>
      <Icon aria-hidden="true" className={clsx("h-5 w-5 shrink-0", icon)} />
      <span className="min-w-0 flex-1">
        <span className="sr-only">{label}: </span>
        <span className="block text-sm font-medium text-foreground">{alert.title}</span>
        {alert.detail && <span className="block text-xs text-text-secondary">{alert.detail}</span>}
      </span>
    </>
  );
}

export function AlertsPanel({ alerts, wide = false }: { alerts: DashboardAlert[]; wide?: boolean }) {
  if (alerts.length === 0) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-secondary">
        <CircleCheck aria-hidden="true" className="h-5 w-5 text-success" />
        Tudo em dia. Nenhuma pendência agora.
      </p>
    );
  }

  const rowClass = "flex min-h-11 w-full items-center gap-3 px-3 py-2";
  return (
    <ul className={clsx("grid grid-cols-1 items-start gap-2 md:grid-cols-2", wide ? "xl:grid-cols-3" : "xl:grid-cols-1")}>
      {alerts.map((alert) => (
        <li key={alert.key} className={clsx("rounded-lg border", TONE[alert.tone].box)}>
          {alert.items && alert.items.length > 0 ? (
            <details className="group">
              <summary
                className={clsx(rowClass, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}
              >
                <AlertText alert={alert} />
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-text-secondary group-open:rotate-180"
                />
              </summary>
              <div className="border-t border-border px-3 py-2 text-sm">
                <ul className="space-y-1">
                  {alert.items.map((item) => (
                    <li key={item.key} className="flex justify-between gap-3 text-text-secondary">
                      <span className="min-w-0">{item.label}</span>
                      <span className="shrink-0 font-medium text-foreground">{item.value}</span>
                    </li>
                  ))}
                </ul>
                {alert.footer && <p className="mt-2 text-xs text-text-secondary">{alert.footer}</p>}
                {alert.href && (
                  <Link href={alert.href} className="mt-1 inline-block py-1 font-medium text-foreground underline">
                    {alert.linkLabel ?? "Abrir"}
                  </Link>
                )}
              </div>
            </details>
          ) : alert.href ? (
            <Link href={alert.href} className={clsx(rowClass, "rounded-lg hover:bg-surface-hover")}>
              <AlertText alert={alert} />
              <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-text-secondary" />
            </Link>
          ) : (
            <div className={rowClass}>
              <AlertText alert={alert} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
