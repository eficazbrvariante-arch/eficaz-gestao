"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import {
  canEditCommission,
  canManageEmployeeLedger,
  canManageSettings,
  canPayCommission,
} from "@/lib/permissions";
import { adjustCommissionPaymentEnd } from "@/modules/employees/commission-payment-service";
import { registerSettlement, revertSettlement, type SettlementInput } from "@/modules/employees/settlement-service";
import { recordAudit } from "@/modules/audit/audit-service";
import {
  createEmployeeLedgerEntry,
  deleteEmployeeLedgerEntry,
  isPartOfSettlement,
  PART_OF_SETTLEMENT_ERROR,
  settleEmployeeLedgerEntry,
  revertEmployeeLedgerEntryToPending,
  revertPaidDebtEntriesToPending,
} from "@/modules/employees/employee-ledger-service";
import { EMPLOYEE_LEDGER_TYPE_LABELS } from "@/lib/validations/employee-ledger";
import { formatBRL } from "@/lib/format";
import { setDefaultCommissionPercent } from "@/modules/employees/commission-service";
import {
  mergeEmployees,
  previewEmployeeMerge,
  type EmployeeMergeInput,
  type EmployeeMergePreview,
} from "@/modules/employees/employee-merge-service";
import { setHourlyRate } from "@/modules/employees/hourly-payment-service";
import {
  createEmployeeLedgerEntrySchema,
  setHourlyRateSchema,
  settlementSchema,
  type CreateEmployeeLedgerEntryInput,
  type SetHourlyRateInput,
} from "@/lib/validations/employee-ledger";

export type EmployeeOption = { id: string; name: string };

/** Colaboradores ativos do tenant, qualquer papel — não só quem vende. */
export async function listEmployeesAction(): Promise<EmployeeOption[]> {
  const user = await requireUser();
  return prisma.user.findMany({
    where: { tenantId: user.tenantId, active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function createEmployeeLedgerEntryAction(input: CreateEmployeeLedgerEntryInput) {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para registrar lançamentos de colaboradores." };
  }

  const parsed = createEmployeeLedgerEntrySchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const result = await createEmployeeLedgerEntry(
    { tenantId: user.tenantId, createdById: user.id },
    parsed.data
  );
  if (!result.ok) return { error: result.error };

  revalidatePath("/colaboradores");
  return {
    success:
      parsed.data.type === "PURCHASE"
        ? `Lançamento registrado — ${formatBRL(result.amount)} já com o desconto de colaborador.`
        : "Lançamento registrado.",
  };
}

export async function settleEmployeeLedgerEntryAction(id: string) {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para quitar lançamentos de colaboradores." };
  }

  const result = await settleEmployeeLedgerEntry(user.tenantId, id);
  if (!result.ok) return { error: result.error };

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/[userId]/pagamento", "page");
  return {
    success:
      result.deducted > 0
        ? `Lançamento quitado — ${formatBRL(result.deducted)} de adiantamento/mercadoria descontado(s) automaticamente.`
        : "Lançamento quitado.",
  };
}

/**
 * Corrige um "Marcar como pago" (ou confirmação por selfie no Ponto) feito
 * por engano — ex.: Adiantamento/Mercadoria que o colaborador só confirmou
 * ter levado, mas o sistema fechou como se a dívida já tivesse sido quitada.
 */
export async function revertEmployeeLedgerEntryToPendingAction(id: string) {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para alterar lançamentos de colaboradores." };
  }

  const result = await revertEmployeeLedgerEntryToPending(user.tenantId, id);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee_ledger.revert_to_pending",
    entity: "EmployeeLedgerEntry",
    entityId: id,
    description: "Reverteu lançamento de pago para pendente (correção de quitação por engano).",
  });

  revalidatePath("/colaboradores");
  return { success: "Lançamento voltou a ficar pendente." };
}

/**
 * Mesma correção acima, em lote pra um colaborador: devolve pra pendente
 * TODOS os Adiantamento/Mercadoria dele que estão como pagos. Serve pra
 * limpar de uma vez a dívida que a confirmação por selfie no Ponto fechava
 * por engano (bug corrigido em setembro/2026) — clicar linha por linha em
 * quem tem meses de histórico era inviável.
 */
export async function revertEmployeeDebtEntriesToPendingAction(userId: string) {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para alterar lançamentos de colaboradores." };
  }

  const result = await revertPaidDebtEntriesToPending(user.tenantId, userId);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee_ledger.revert_to_pending",
    entity: "User",
    entityId: userId,
    description: `Reverteu em lote ${result.count} lançamento(s) de adiantamento/mercadoria de pago para pendente — ${formatBRL(result.total)} voltaram a contar como desconto.`,
  });

  revalidatePath("/colaboradores");
  revalidatePath(`/colaboradores/${userId}/pagamento`);
  return {
    success: `${result.count} lançamento(s) voltaram a ficar pendentes — ${formatBRL(result.total)} a descontar das horas.`,
  };
}

export async function deleteEmployeeLedgerEntryAction(id: string) {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para excluir lançamentos de colaboradores." };
  }
  // Excluir pagamento de comissão libera as vendas pra serem pagas de novo —
  // mesma trava de quem paga (só Admin).
  const target = await prisma.employeeLedgerEntry.findFirst({
    where: { id, tenantId: user.tenantId },
    select: { type: true },
  });
  if (target?.type === "COMMISSION_PAYMENT" && !canPayCommission(user.role)) {
    return { error: "Só o Administrador pode excluir um pagamento de comissão." };
  }

  const result = await deleteEmployeeLedgerEntry(user.tenantId, id);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee_ledger.delete",
    entity: "EmployeeLedgerEntry",
    entityId: id,
    description: `Excluiu lançamento de ${result.userName} — ${EMPLOYEE_LEDGER_TYPE_LABELS[result.type as keyof typeof EMPLOYEE_LEDGER_TYPE_LABELS]} de ${formatBRL(result.amount)}.`,
  });

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/pdv");
  return { success: "Lançamento excluído." };
}

export async function setDefaultCommissionPercentAction(percent: number) {
  const user = await requireUser();
  if (!canEditCommission(user.role)) {
    return { error: "Seu perfil não tem permissão para configurar a comissão." };
  }
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    return { error: "Informe um percentual entre 0 e 100." };
  }

  await setDefaultCommissionPercent(user.tenantId, percent);
  revalidatePath("/colaboradores");
  return { success: "Comissão geral atualizada." };
}

/**
 * Liga/desliga a comissão geral em todos os produtos ativos de uma vez —
 * atalho pra quem quer que a comissão geral valha pro catálogo inteiro, sem
 * precisar marcar produto por produto em Produtos (percentual individual
 * continua sendo exceção, ajustada depois na edição de cada produto).
 */
export async function setAllProductsCommissionEnabledAction(enabled: boolean) {
  const user = await requireUser();
  if (!canEditCommission(user.role)) {
    return { error: "Seu perfil não tem permissão para configurar comissão." };
  }

  const result = await prisma.product.updateMany({
    where: { tenantId: user.tenantId, active: true },
    data: { commissionEnabled: enabled },
  });

  revalidatePath("/colaboradores");
  revalidatePath("/produtos");
  return {
    success: enabled
      ? `${result.count} produto(s) marcado(s) como comissionado(s).`
      : `Comissão removida de ${result.count} produto(s).`,
  };
}

export type CommissionProductOption = {
  id: string;
  name: string;
  salePrice: number;
  commissionEnabled: boolean;
};

/**
 * Busca produto ativo pelo nome, pra marcar/desmarcar comissão individual —
 * ver `ProdutosComissionadosPicker`.
 */
export async function searchCommissionProductsAction(
  query: string
): Promise<CommissionProductOption[]> {
  const user = await requireUser();
  if (!canEditCommission(user.role)) return [];
  const term = query.trim();
  if (term.length < 2) return [];

  const products = await prisma.product.findMany({
    where: { tenantId: user.tenantId, active: true, name: { contains: term, mode: "insensitive" } },
    select: { id: true, name: true, salePrice: true, commissionEnabled: true },
    orderBy: { name: "asc" },
    take: 20,
  });

  return products.map((p) => ({
    id: p.id,
    name: p.name,
    salePrice: Number(p.salePrice),
    commissionEnabled: p.commissionEnabled,
  }));
}

/** Liga/desliga a comissão de um único produto — usado pela busca acima. */
export async function setProductCommissionEnabledAction(productId: string, enabled: boolean) {
  const user = await requireUser();
  if (!canEditCommission(user.role)) {
    return { error: "Seu perfil não tem permissão para configurar comissão." };
  }

  const result = await prisma.product.updateMany({
    where: { id: productId, tenantId: user.tenantId },
    data: { commissionEnabled: enabled },
  });
  if (result.count === 0) return { error: "Produto não encontrado." };

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/produtos-comissionados");
  revalidatePath("/produtos");
  return { success: enabled ? "Produto comissionado." : "Comissão removida do produto." };
}

/**
 * Desliga a comissão de vários produtos de uma vez — usado na página
 * "Produtos comissionados" (revisão em lote: desmarca vários, clica Salvar).
 */
export async function bulkRemoveProductCommissionAction(productIds: string[]) {
  const user = await requireUser();
  if (!canEditCommission(user.role)) {
    return { error: "Seu perfil não tem permissão para configurar comissão." };
  }
  if (productIds.length === 0) return { success: "Nenhuma alteração." };

  const result = await prisma.product.updateMany({
    where: { id: { in: productIds }, tenantId: user.tenantId },
    data: { commissionEnabled: false },
  });

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/produtos-comissionados");
  revalidatePath("/produtos");
  return { success: `Comissão removida de ${result.count} produto(s).` };
}

/**
 * Valor pago por hora — mesma trava de `canEditCommission` (só ADMIN decide
 * quanto cada colaborador ganha), diferente do restante do painel de
 * Colaboradores, que Gerente também opera.
 */
export async function setHourlyRateAction(input: SetHourlyRateInput) {
  const user = await requireUser();
  if (!canEditCommission(user.role)) {
    return { error: "Seu perfil não tem permissão para configurar o valor por hora." };
  }

  const parsed = setHourlyRateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  }

  const found = await setHourlyRate(user.tenantId, parsed.data.userId, parsed.data.hourlyRate);
  if (!found) return { error: "Colaborador não encontrado." };

  revalidatePath("/colaboradores");
  revalidatePath(`/colaboradores/${parsed.data.userId}/pagamento`);
  return { success: "Valor por hora atualizado." };
}

/**
 * Arquivar/reativar colaborador direto em Colaboradores (pedido do dono:
 * freelancer que não volta mais ou que só vem em temporada). Mesmo efeito do
 * "Desativar" de Usuários — `active = false` bloqueia o login na hora (ver
 * `requireUser`) e tira do painel e do Ranking; reativar devolve tudo como
 * estava (histórico, comissão, lançamentos). Só ADMIN, igual a Usuários.
 */
export async function setEmployeeArchivedAction(
  userId: string,
  archived: boolean
): Promise<{ error: string } | { success: string }> {
  const actor = await requireUser();
  if (!canManageSettings(actor.role)) {
    return { error: "Só o Administrador pode arquivar ou reativar colaboradores." };
  }
  if (userId === actor.id) return { error: "Você não pode arquivar a própria conta." };

  const target = await prisma.user.findFirst({
    where: { id: userId, tenantId: actor.tenantId },
    select: { id: true, name: true, role: true, active: true, mergedIntoId: true },
  });
  if (!target) return { error: "Colaborador não encontrado." };
  if (target.mergedIntoId) {
    return { error: `${target.name} foi unificado(a) em outro cadastro e fica guardado(a) só para conferência.` };
  }
  if (target.role === "ADMIN") {
    return { error: "Administrador não é arquivado por aqui — use Usuários." };
  }
  if (target.active === !archived) {
    return { success: archived ? `${target.name} já está arquivado(a).` : `${target.name} já está ativo(a).` };
  }

  await prisma.user.update({ where: { id: target.id }, data: { active: !archived } });

  await recordAudit({
    tenantId: actor.tenantId,
    userId: actor.id,
    userName: actor.name ?? actor.email ?? "Usuário",
    action: archived ? "user.deactivate" : "user.activate",
    entity: "User",
    entityId: target.id,
    description: `${archived ? "Arquivou" : "Reativou"} o colaborador ${target.name} (em Colaboradores).`,
  });

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/usuarios");
  revalidatePath("/pdv");
  revalidatePath("/ponto", "layout");
  revalidatePath("/lancamentos");
  return { success: archived ? `${target.name} arquivado(a).` : `${target.name} reativado(a).` };
}

/**
 * "Desfazer pagamento" na tela de comissão — corrige pagamento feito no
 * período errado: apaga o lançamento e as vendas voltam pra "A pagar"
 * (cascade em `CommissionPaymentSale`). Só Admin, mesma trava de pagar.
 */
export async function undoCommissionPaymentAction(
  entryId: string
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canPayCommission(user.role)) {
    return { error: "Só o Administrador pode desfazer pagamento de comissão." };
  }

  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id: entryId, tenantId: user.tenantId, type: "COMMISSION_PAYMENT" },
    select: {
      id: true,
      userId: true,
      amount: true,
      commissionPeriodFrom: true,
      commissionPeriodTo: true,
      user: { select: { name: true } },
      _count: { select: { commissionSales: true } },
    },
  });
  if (!entry) return { error: "Pagamento de comissão não encontrado." };
  if (await isPartOfSettlement(user.tenantId, entry.id)) return { error: PART_OF_SETTLEMENT_ERROR };

  await prisma.employeeLedgerEntry.delete({ where: { id: entry.id } });

  const period =
    entry.commissionPeriodFrom && entry.commissionPeriodTo
      ? `${entry.commissionPeriodFrom.toISOString().slice(0, 10)} a ${entry.commissionPeriodTo.toISOString().slice(0, 10)}`
      : "período não registrado";
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "commission.payment_undo",
    entity: "User",
    entityId: entry.userId,
    description: `Desfez o pagamento de comissão de ${entry.user.name} (${period}, ${formatBRL(Number(entry.amount))}, ${entry._count.commissionSales} venda(s)).`,
  });

  revalidatePath("/colaboradores");
  revalidatePath(`/colaboradores/${entry.userId}/comissao`);
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/pdv");
  return { success: `Pagamento desfeito — ${entry._count.commissionSales} venda(s) voltaram para "A pagar".` };
}

/** "Corrigir período" de um pagamento de comissão (só encurta o fim). Só Admin. */
export async function adjustCommissionPaymentEndAction(
  entryId: string,
  newTo: string
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canPayCommission(user.role)) {
    return { error: "Só o Administrador pode corrigir pagamento de comissão." };
  }

  const entry = await prisma.employeeLedgerEntry.findFirst({
    where: { id: entryId, tenantId: user.tenantId },
    select: { userId: true, commissionPeriodTo: true, user: { select: { name: true } } },
  });
  const result = await adjustCommissionPaymentEnd(user.tenantId, entryId, newTo);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "commission.payment_adjust",
    entity: "User",
    entityId: entry?.userId ?? null,
    description: `Corrigiu o término do pagamento de comissão de ${entry?.user.name ?? "colaborador"} de ${entry?.commissionPeriodTo?.toISOString().slice(0, 10) ?? "?"} para ${newTo}: ficou ${formatBRL(result.amount)} (${result.saleCount} venda(s)); ${result.releasedCount} venda(s) (${formatBRL(result.releasedAmount)}) voltaram para "A pagar".`,
  });

  revalidatePath("/colaboradores");
  if (entry) revalidatePath(`/colaboradores/${entry.userId}/comissao`);
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/pdv");
  return {
    success: `Período corrigido: ficou ${formatBRL(result.amount)} (${result.saleCount} venda(s)). ${result.releasedCount} venda(s) voltaram para "A pagar".`,
  };
}

/** Conferência antes de unificar cadastros duplicados: não altera nada. Só Admin. */
export async function previewEmployeeMergeAction(
  input: Omit<EmployeeMergeInput, "moveSales">
): Promise<{ error: string } | { preview: EmployeeMergePreview }> {
  const user = await requireUser();
  if (!canManageSettings(user.role)) {
    return { error: "Só o Administrador pode unificar cadastros." };
  }
  const result = await previewEmployeeMerge(user.tenantId, input);
  return "error" in result ? { error: result.error } : { preview: result };
}

/** Copia ponto e lançamentos para o cadastro de destino e guarda os antigos (ver `mergeEmployees`). Só Admin. */
export async function mergeEmployeesAction(
  input: EmployeeMergeInput
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canManageSettings(user.role)) {
    return { error: "Só o Administrador pode unificar cadastros." };
  }

  const result = await mergeEmployees({ tenantId: user.tenantId, createdById: user.id }, input);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee.merge",
    entity: "User",
    entityId: input.targetUserId,
    description: `Unificou ${result.sourceNames.join(" e ")} em ${result.targetName}: ${result.attendanceEntries} marcação(ões) de ponto e ${result.ledgerEntries} lançamento(s) copiados, ${result.salesMoved} venda(s) passada(s) para o novo cadastro.`,
  });

  revalidatePath("/colaboradores");
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/ponto");
  revalidatePath("/usuarios");
  revalidatePath("/pdv");
  return {
    success: `Cadastros unificados em ${result.targetName}: ${result.attendanceEntries} marcação(ões) de ponto, ${result.ledgerEntries} lançamento(s) e ${result.salesMoved} venda(s).`,
  };
}

function revalidateEmployeePayments(userId: string) {
  revalidatePath("/colaboradores");
  revalidatePath(`/colaboradores/${userId}/pagamento`);
  revalidatePath(`/colaboradores/${userId}/comissao`);
  revalidatePath("/colaboradores/ranking-comissao");
  revalidatePath("/dashboard");
  revalidatePath("/pdv");
}

/**
 * Pagamento único: horas + comissão + pendências, menos o que o colaborador
 * deve. O servidor recalcula tudo; o total da tela só serve de conferência.
 */
export async function registerSettlementAction(
  input: SettlementInput
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para registrar pagamentos de colaboradores." };
  }
  const parsed = settlementSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const data = parsed.data;
  if (data.includeCommission && !canPayCommission(user.role)) {
    return { error: "Só o Administrador pode pagar comissão." };
  }

  const result = await registerSettlement({ tenantId: user.tenantId, createdById: user.id }, data);
  if (!result.ok) return { error: result.error };

  const employee = await prisma.user.findFirst({
    where: { id: data.userId, tenantId: user.tenantId },
    select: { name: true },
  });
  const name = employee?.name ?? "colaborador";
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee.settlement",
    entity: "User",
    entityId: data.userId,
    description: `Pagou ${name} (${data.from} a ${data.to}): ${formatBRL(result.credits)} menos ${formatBRL(result.deducted)} de descontos = ${formatBRL(result.net)}.`,
  });

  revalidateEmployeePayments(data.userId);
  if (result.net < 0) return { success: `Quitado. ${name} pagou ${formatBRL(-result.net)} à loja.` };
  return {
    success:
      result.deducted > 0
        ? `Pago ${formatBRL(result.net)} a ${name}, já com ${formatBRL(result.deducted)} de descontos quitados.`
        : `Pago ${formatBRL(result.net)} a ${name}.`,
  };
}

/** Desfaz um pagamento inteiro. Com `edit`, devolve o que estava nele para o painel reabrir igual. */
export async function revertSettlementAction(
  userId: string,
  key: string,
  edit: boolean
): Promise<
  | { error: string }
  | { success: string; reopen: Extract<Awaited<ReturnType<typeof revertSettlement>>, { ok: true }>["reopen"] }
> {
  const user = await requireUser();
  if (!canManageEmployeeLedger(user.role)) {
    return { error: "Seu perfil não tem permissão para reverter pagamentos de colaboradores." };
  }

  const result = await revertSettlement(user.tenantId, userId, key, {
    canRevertCommission: canPayCommission(user.role),
    reopenHours: edit,
  });
  if (!result.ok) return { error: result.error };

  const employee = await prisma.user.findFirst({
    where: { id: userId, tenantId: user.tenantId },
    select: { name: true },
  });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "employee.settlement_revert",
    entity: "User",
    entityId: userId,
    description: `${edit ? "Abriu para editar" : "Reverteu"} o pagamento de ${employee?.name ?? "colaborador"} no valor de ${formatBRL(result.net)}.`,
  });

  revalidateEmployeePayments(userId);
  return {
    success: edit
      ? "Pagamento aberto para editar. Corrija abaixo e pague de novo — enquanto isso ele está em aberto."
      : "Pagamento revertido. Tudo voltou a ficar em aberto.",
    reopen: result.reopen,
  };
}
