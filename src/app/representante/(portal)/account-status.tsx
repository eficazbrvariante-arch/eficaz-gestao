import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import { clsx } from "@/lib/clsx";

/** Situação da conta em cor, texto e ícone: verde em dia, amarelo falta repassar, vermelho vencido. */
export function AccountStatus({ balance, overdue = false, dark = false }: { balance: number; overdue?: boolean; dark?: boolean }) {
  const status =
    overdue ? "late" : balance > 0 ? "open" : "ok";
  const { icon: Icon, label, light, night } = {
    ok: { icon: CircleCheck, label: balance < 0 ? "Você tem a receber" : "Tudo em dia", light: "border-green-600 bg-green-50 text-green-800", night: "border-success/60 bg-success/10" },
    open: { icon: TriangleAlert, label: "Falta repassar", light: "border-amber-500 bg-amber-50 text-amber-900", night: "border-warning/60 bg-warning/10" },
    late: { icon: CircleX, label: "Acerto vencido", light: "border-red-600 bg-red-50 text-red-800", night: "border-danger/60 bg-danger/10" },
  }[status];
  return (
    <span className={clsx("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold", dark ? night : light)}>
      <Icon aria-hidden="true" className="h-4 w-4" />
      {label}
    </span>
  );
}
