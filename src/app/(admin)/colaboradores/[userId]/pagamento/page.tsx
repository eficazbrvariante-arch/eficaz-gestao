import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canEditCommission, canManageEmployeeLedger, canManageSettings, canPayCommission } from "@/lib/permissions";
import { getCommissionPaymentPreview } from "@/modules/employees/commission-payment-service";
import { computeHourlyPaymentPreview, listWorkedDays } from "@/modules/employees/hourly-payment-service";
import { listSettlements } from "@/modules/employees/settlement-service";
import { resolvePeriod } from "../../../relatorios/period";
import { PeriodPicker } from "../../../relatorios/report-nav";
import { SettlementPanel, type PendingItem } from "./settlement-panel";

/** Horas + comissão − descontos do colaborador, num pagamento só. */
export default async function PagamentoColaboradorPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ de?: string; ate?: string }>;
}) {
  const { userId } = await params;
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
        Seu perfil não tem permissão para acessar esta página.
      </div>
    );
  }

  const employee = await prisma.user.findFirst({
    where: { id: userId, tenantId: user.tenantId },
    select: { id: true, name: true, hourlyRate: true, mergedIntoId: true },
  });
  if (!employee || (employee.mergedIntoId && !canManageSettings(user.role))) notFound();

  const period = resolvePeriod(await searchParams);
  const [hours, workedDays, commission, pending, settlements] = await Promise.all([
    computeHourlyPaymentPreview(user.tenantId, userId, period),
    listWorkedDays(user.tenantId, userId, period),
    getCommissionPaymentPreview(user.tenantId, userId, period),
    prisma.employeeLedgerEntry.findMany({
      where: { tenantId: user.tenantId, userId, status: "PENDING" },
      select: { id: true, type: true, amount: true, description: true, createdAt: true, hourlyPeriodTo: true },
      orderBy: { createdAt: "asc" },
    }),
    listSettlements(user.tenantId, userId),
  ]);

  // Só as últimas horas lançadas podem ser recalculadas: a contagem recomeça depois delas.
  const pendingItems: PendingItem[] = pending.map((entry) => ({
    id: entry.id,
    type: entry.type,
    amount: Number(entry.amount),
    description: entry.description,
    createdAt: entry.createdAt,
    canRecalculate: entry.hourlyPeriodTo?.toISOString().slice(0, 10) === hours.coveredThrough,
  }));

  return (
    <div>
      <div className="mb-6">
        <Link href="/colaboradores" className="text-sm text-text-muted hover:underline">
          ← Voltar para Colaboradores
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-foreground">Horas e comissão — {employee.name}</h1>
        <p className="text-sm text-text-muted">Escolha o período, confira o total e pague tudo de uma vez.</p>
      </div>

      <div className="mb-6">
        <PeriodPicker period={period} />
      </div>

      <SettlementPanel
        userId={employee.id}
        userName={employee.name}
        from={period.from}
        to={period.to}
        hourlyRate={Number(employee.hourlyRate)}
        canEditRate={canEditCommission(user.role)}
        canPayCommission={canPayCommission(user.role)}
        hours={hours}
        workedDays={workedDays}
        commission={{
          unpaidAmount: commission.unpaidAmount,
          unpaidCount: commission.unpaidSaleIds.length,
          paidAmount: commission.paidAmount,
        }}
        pending={pendingItems}
        settlements={settlements}
      />
    </div>
  );
}
