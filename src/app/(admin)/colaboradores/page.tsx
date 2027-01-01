import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canEditCommission, canManageEmployeeLedger, canManageSettings } from "@/lib/permissions";
import { formatBRL, formatDateTime } from "@/lib/format";
import { StatCard } from "@/components/admin/stat-card";
import { getEmployeeLedgerSummary } from "@/modules/employees/employee-ledger-service";
import { getCommissionTotalsByUsers } from "@/modules/employees/commission-service";
import { listEmployeeMerges } from "@/modules/employees/employee-merge-service";
import { EmployeeMergePanel, type EmployeeMergeOption } from "./employee-merge-panel";
import {
  EmployeeLedgerPanel,
  type ArchivedEmployeeRow,
  type EmployeeCardRow,
  type EmployeeLedgerEntryRow,
} from "./employee-ledger-panel";

export default async function ColaboradoresPage() {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
        Seu perfil não tem permissão para acessar o painel de colaboradores.
      </div>
    );
  }

  const [sellers, archivedUsers, tenant, debtSummary, entries, totalActiveProducts, commissionedProducts] =
    await Promise.all([
      prisma.user.findMany({
        where: { tenantId: user.tenantId, active: true, role: { in: ["SELLER", "MANAGER"] } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      // Arquivados = inativos (ver `setEmployeeArchivedAction`) — fora dos
      // cards e do Ranking, listados à parte pra reativar quando voltarem.
      prisma.user.findMany({
        where: { tenantId: user.tenantId, active: false, mergedIntoId: null, role: { in: ["SELLER", "MANAGER"] } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { defaultCommissionPercent: true },
      }),
      getEmployeeLedgerSummary(user.tenantId),
      prisma.employeeLedgerEntry.findMany({
        where: { tenantId: user.tenantId, user: { mergedIntoId: null } },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.product.count({ where: { tenantId: user.tenantId, active: true } }),
      prisma.product.count({
        where: { tenantId: user.tenantId, active: true, commissionEnabled: true },
      }),
    ]);

  const commissionTotals = await getCommissionTotalsByUsers(
    user.tenantId,
    sellers.map((s) => s.id)
  );
  const debtByUser = new Map(debtSummary.map((row) => [row.userId, row]));

  const cardRows: EmployeeCardRow[] = sellers.map((seller) => {
    const debt = debtByUser.get(seller.id);
    return {
      userId: seller.id,
      userName: seller.name,
      advancePending: debt?.advancePending ?? 0,
      purchasePending: debt?.purchasePending ?? 0,
      hourlyPending: debt?.hourlyPending ?? 0,
      otherPending: debt?.otherPending ?? 0,
      totalPending: debt?.totalPending ?? 0,
      commissionTotal: commissionTotals.get(seller.id) ?? 0,
    };
  });

  const entryRows: EmployeeLedgerEntryRow[] = entries.map((entry) => ({
    id: entry.id,
    userId: entry.userId,
    userName: entry.user.name,
    type: entry.type,
    amount: Number(entry.amount),
    description: entry.description,
    status: entry.status,
    createdAt: entry.createdAt,
    paidSelfieUrl: entry.paidSelfieUrl,
    selfieUrl: entry.selfieUrl,
    deductedInHourlyPayment: entry.deductedInEntryId !== null,
  }));

  const totalPending = debtSummary.reduce((sum, row) => sum + row.totalPending, 0);

  const archivedRows: ArchivedEmployeeRow[] = archivedUsers.map((archived) => {
    const debt = debtByUser.get(archived.id);
    return {
      userId: archived.id,
      userName: archived.name,
      // Mesma conta do "Total pendente" do card — pra não esquecer de acertar
      // com quem foi arquivado com algo em aberto.
      netPending: debt
        ? Math.round(
            (debt.hourlyPending + debt.otherPending - debt.advancePending - debt.purchasePending) * 100
          ) / 100
        : 0,
    };
  });

  // Só o Admin vê a unificação e os cadastros antigos guardados nela.
  const canMerge = canManageSettings(user.role);
  const [mergeCandidates, merges] = canMerge
    ? await Promise.all([
        prisma.user.findMany({
          // Arquivado não é sugerido em lugar nenhum: pra unificar, reative antes.
          where: { tenantId: user.tenantId, active: true, mergedIntoId: null, role: { in: ["SELLER", "MANAGER"] } },
          select: { id: true, name: true, createdAt: true },
          orderBy: [{ name: "asc" }, { createdAt: "asc" }],
        }),
        listEmployeeMerges(user.tenantId),
      ])
    : [[], []];
  // Os duplicados têm o mesmo nome: a data de criação é o que diferencia na lista.
  const mergeOptions: EmployeeMergeOption[] = mergeCandidates.map((candidate) => ({
    id: candidate.id,
    label: `${candidate.name} — criado em ${formatDateTime(candidate.createdAt)}`,
  }));

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold text-foreground">Colaboradores</h1>
      <p className="mb-6 text-sm text-text-muted">
        Adiantamento de salário, compra de mercadoria e comissão de venda.
      </p>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StatCard label="Total pendente" value={formatBRL(totalPending)} tone="negative" />
        <StatCard
          label="Colaboradores com pendência"
          value={String(debtSummary.length)}
        />
      </div>

      <EmployeeLedgerPanel
        cardRows={cardRows}
        entries={entryRows}
        defaultCommissionPercent={Number(tenant.defaultCommissionPercent)}
        canEditCommission={canEditCommission(user.role)}
        totalActiveProducts={totalActiveProducts}
        commissionedProducts={commissionedProducts}
        archivedRows={archivedRows}
        canArchive={canManageSettings(user.role)}
      />

      {canMerge && <EmployeeMergePanel options={mergeOptions} merges={merges} />}
    </div>
  );
}
