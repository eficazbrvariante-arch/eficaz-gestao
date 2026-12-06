"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canCancelSale, canEditSale } from "@/lib/permissions";
import { cancelSale, editSaleItems, editSalePaymentMethods, reportSaleItemDefect } from "@/modules/sales/sale-service";
import { recordAudit } from "@/modules/audit/audit-service";
import { formatBRL } from "@/lib/format";
import {
  cancelSaleSchema,
  editSaleSchema,
  editSalePaymentsSchema,
  findSaleByNumberSchema,
  reportSaleItemDefectSchema,
  type CancelSaleInput,
  type EditSaleInput,
  type EditSalePaymentsInput,
  type FindSaleByNumberInput,
  type ReportSaleItemDefectInput,
} from "@/lib/validations/sale";

export async function cancelSaleAction(saleId: string, input: CancelSaleInput) {
  const user = await requireUser();
  if (!canCancelSale(user.role)) {
    return { error: "Seu perfil não tem permissão para cancelar vendas." };
  }

  const parsed = cancelSaleSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Informe o motivo do cancelamento." };
  }

  // `skipCredit` (cancelamento sem gerar crédito de loja) é uma função
  // exclusiva do Admin — mesmo que alguém force o campo no payload, um
  // Vendedor/Gerente nunca consegue ativá-lo.
  const skipCredit = parsed.data.skipCredit === true && user.role === "ADMIN";

  const result = await cancelSale(
    user.tenantId,
    saleId,
    user.id,
    parsed.data.reason,
    parsed.data.customerId || null,
    skipCredit
  );
  if (!result.ok) return { error: result.error };

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { number: true, total: true },
  });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "sale.cancel",
    entity: "Sale",
    entityId: saleId,
    description: skipCredit
      ? `Cancelou a venda #${sale?.number} (R$ ${sale?.total}) sem gerar crédito de loja (cancelamento administrativo). Motivo: ${parsed.data.reason}`
      : `Cancelou a venda #${sale?.number} (R$ ${sale?.total}). Motivo: ${parsed.data.reason}`,
  });

  revalidatePath("/vendas");
  revalidatePath(`/vendas/${saleId}`);
  revalidatePath("/caixa");
  revalidatePath("/produtos");
  revalidatePath("/estoque");
  revalidatePath("/dashboard");
  revalidatePath("/clientes");

  return { success: "Venda cancelada e crédito gerado para o cliente." };
}

export async function editSaleAction(saleId: string, input: EditSaleInput) {
  const user = await requireUser();
  if (!canEditSale(user.role)) {
    return { error: "Seu perfil não tem permissão para editar vendas." };
  }

  const parsed = editSaleSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Informe os valores corrigidos." };
  }

  const result = await editSaleItems(
    user.tenantId,
    saleId,
    user.id,
    parsed.data.edits,
    parsed.data.paymentAmounts
  );
  if (!result.ok) return { error: result.error };

  const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { number: true } });
  const description = result.changes
    .map(
      (c) =>
        `"${c.nameSnapshot}": preço ${formatBRL(c.before.unitPrice)} → ${formatBRL(c.after.unitPrice)}, desconto ${formatBRL(c.before.discount)} → ${formatBRL(c.after.discount)}`
    )
    .join("; ");
  const totalChanged = result.totalAfter !== result.totalBefore;
  const paymentsDescription = result.paymentChanges
    .map((p) => `${p.method} ${formatBRL(p.before)} → ${formatBRL(p.after)}`)
    .join("; ");
  const totalDescription = totalChanged
    ? `Total alterado de ${formatBRL(result.totalBefore)} para ${formatBRL(result.totalAfter)} (${result.totalAfter < result.totalBefore ? "devolvido ao cliente" : "cobrado a mais do cliente"}: ${formatBRL(Math.abs(result.totalAfter - result.totalBefore))}). Pagamentos: ${paymentsDescription}.`
    : `Total mantido em ${formatBRL(result.totalAfter)}.`;
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "sale.edit",
    entity: "Sale",
    entityId: saleId,
    description: `Corrigiu a venda #${sale?.number} — ${description}. ${totalDescription}`,
  });

  revalidatePath(`/vendas/${saleId}`);
  revalidatePath("/vendas");
  if (totalChanged) {
    revalidatePath("/caixa");
    revalidatePath("/dashboard");
    revalidatePath("/clientes");
  }

  return { success: "Venda corrigida." };
}

export async function editSalePaymentMethodAction(saleId: string, input: EditSalePaymentsInput) {
  const user = await requireUser();
  if (!canEditSale(user.role)) {
    return { error: "Seu perfil não tem permissão para editar vendas." };
  }

  const parsed = editSalePaymentsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Informe as formas de pagamento corrigidas." };
  }

  const result = await editSalePaymentMethods(user.tenantId, saleId, parsed.data.edits);
  if (!result.ok) return { error: result.error };

  const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { number: true } });
  const description = result.changes
    .map((c) => `${formatBRL(c.amount)}: ${c.before} → ${c.after}`)
    .join("; ");
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "sale.payment_method_edit",
    entity: "Sale",
    entityId: saleId,
    description: `Corrigiu a forma de pagamento da venda #${sale?.number} — ${description}.`,
  });

  revalidatePath(`/vendas/${saleId}`);
  revalidatePath("/vendas");
  revalidatePath("/caixa");

  return { success: "Forma de pagamento corrigida." };
}

export async function reportSaleItemDefectAction(saleId: string, input: ReportSaleItemDefectInput) {
  const user = await requireUser();
  if (!canCancelSale(user.role)) {
    return { error: "Seu perfil não tem permissão para registrar trocas." };
  }

  const parsed = reportSaleItemDefectSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Preencha o motivo e a foto do defeito." };
  }

  const result = await reportSaleItemDefect(user.tenantId, saleId, user.id, {
    saleItemId: parsed.data.saleItemId,
    quantity: parsed.data.quantity,
    reason: parsed.data.reason,
    photoUrls: parsed.data.photoUrls,
    creditCustomerId: parsed.data.customerId || null,
  });
  if (!result.ok) return { error: result.error };

  const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { number: true } });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "sale.item_defect",
    entity: "Sale",
    entityId: saleId,
    description: `Registrou troca por defeito na venda #${sale?.number}. Motivo: ${parsed.data.reason}`,
  });

  revalidatePath(`/vendas/${saleId}`);
  revalidatePath("/clientes");

  return { success: "Troca registrada e crédito gerado para o cliente." };
}

/**
 * Localiza uma venda pelo número do cupom (não pelo id interno) — é o que o
 * cliente tem em mãos pra pedir uma troca. Qualquer papel que vende pode
 * usar: não abre acesso a mais nada além do que já era possível abrindo o
 * link direto do comprovante (/vendas/{id}), que nunca teve trava por papel.
 */
export async function findSaleByNumberAction(input: FindSaleByNumberInput) {
  const user = await requireUser();

  const parsed = findSaleByNumberSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Informe um número de cupom válido." };
  }

  const sale = await prisma.sale.findUnique({
    where: { tenantId_number: { tenantId: user.tenantId, number: parsed.data.number } },
    select: { id: true },
  });

  if (!sale) {
    return { error: `Nenhuma venda encontrada com o número #${parsed.data.number}.` };
  }

  return { saleId: sale.id };
}

/**
 * Liga/desliga a comissão de uma venda concluída — só ADMIN. Com a comissão
 * desativada a venda sai de todo cálculo de comissão/faixa/ranking e do
 * histórico do vendedor, e some da lista de Vendas de quem não é ADMIN
 * (continua nos Relatórios). Reversível; cada mudança vai pro `AuditLog`.
 */
export async function toggleSaleCommissionAction(saleId: string, disable: boolean) {
  const user = await requireUser();
  if (user.role !== "ADMIN") {
    return { error: "Só o administrador pode alterar a comissão de uma venda." };
  }

  const sale = await prisma.sale.findFirst({
    where: { id: saleId, tenantId: user.tenantId },
    select: { number: true, status: true, commissionDisabled: true, seller: { select: { name: true } } },
  });
  if (!sale) return { error: "Venda não encontrada." };
  if (sale.status !== "COMPLETED") return { error: "Só vendas concluídas têm comissão." };
  if (sale.commissionDisabled === disable) {
    return { success: disable ? "A comissão desta venda já está desativada." : "A comissão desta venda já está ativa." };
  }

  await prisma.sale.update({
    where: { id: saleId },
    data: { commissionDisabled: disable, commissionDisabledAt: disable ? new Date() : null },
  });

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "sale.commission_toggle",
    entity: "Sale",
    entityId: saleId,
    description: disable
      ? `Desativou a comissão da venda #${sale.number} (vendedor: ${sale.seller.name}).`
      : `Reativou a comissão da venda #${sale.number} (vendedor: ${sale.seller.name}).`,
  });

  revalidatePath(`/vendas/${saleId}`);
  revalidatePath("/vendas");
  revalidatePath("/colaboradores", "layout");

  return { success: disable ? "Comissão desta venda desativada." : "Comissão desta venda reativada." };
}
