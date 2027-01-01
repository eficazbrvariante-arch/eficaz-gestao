"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageFiado, canMergeCustomers } from "@/lib/permissions";
import { customerSchema, type CustomerInput } from "@/lib/validations/customer";
import { passwordSchema } from "@/lib/validations/customer-auth";
import {
  createFiadoEntrySchema,
  grantStoreCreditSchema,
  zeroStoreCreditSchema,
  editSaleCreditSchema,
  type CreateFiadoEntryInput,
  type EditSaleCreditInput,
  type GrantStoreCreditInput,
  type ZeroStoreCreditInput,
} from "@/lib/validations/fiado";
import {
  adminSetCustomerPassword,
  generateRandomPassword,
  grantManualStoreCredit,
  zeroCustomerStoreCredit,
  editSaleCancelCredit,
  deleteStoreCredit,
  mergeCustomers,
  nextEficazNumber,
} from "@/modules/customers/customer-service";
import {
  createFiadoEntry,
  receiveFiadoPayment,
  revertFiadoPayment,
  type FiadoReceiptMethod,
} from "@/modules/fiado/fiado-service";
import { formatBRL } from "@/lib/format";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { recordAudit } from "@/modules/audit/audit-service";

/** `YYYY-MM-DD` (fuso de Brasília) para `Date`, ao meio-dia para não escorregar de dia. */
function parseDateOnly(value: string | undefined) {
  if (!value) return null;
  return new Date(`${value}T12:00:00-03:00`);
}

function normalize(data: CustomerInput) {
  return {
    name: data.name,
    document: data.document || null,
    phone: data.phone || null,
    whatsapp: data.whatsapp || null,
    email: data.email || null,
    addressStreet: data.addressStreet || null,
    addressNumber: data.addressNumber || null,
    addressCity: data.addressCity || null,
    addressState: data.addressState || null,
    addressZip: data.addressZip || null,
    notes: data.notes || null,
    birthDate: parseDateOnly(data.birthDate),
  };
}

export async function createCustomerAction(input: CustomerInput) {
  const user = await requireUser();
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return { error: "Dados inválidos." };

  await prisma.$transaction(async (tx) => {
    const eficazNumber = await nextEficazNumber(tx, user.tenantId);
    await tx.customer.create({
      data: { tenantId: user.tenantId, eficazNumber, ...normalize(parsed.data) },
    });
  });

  revalidatePath("/clientes");
  redirect("/clientes");
}

export async function updateCustomerAction(id: string, input: CustomerInput) {
  const user = await requireUser();
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) return { error: "Dados inválidos." };

  const result = await prisma.customer.updateMany({
    where: { id, tenantId: user.tenantId },
    data: normalize(parsed.data),
  });
  if (result.count === 0) return { error: "Cliente não encontrado." };

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  redirect("/clientes");
}

export async function deleteCustomerAction(id: string) {
  const user = await requireUser();
  await prisma.customer.deleteMany({ where: { id, tenantId: user.tenantId } });
  revalidatePath("/clientes");
}

/** Lojista define a senha manualmente (ex.: cliente ligou pedindo ajuda). */
export async function adminSetCustomerPasswordAction(customerId: string, newPassword: string) {
  const user = await requireUser();
  const parsed = passwordSchema.safeParse(newPassword);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Senha inválida." };

  const result = await adminSetCustomerPassword(user.tenantId, customerId, parsed.data);
  if (!result.ok) return { error: result.error };

  revalidatePath(`/clientes/${customerId}`);
  return { success: "Senha definida com sucesso." };
}

/**
 * Gera uma senha aleatória, já grava no cliente, e devolve o link do
 * WhatsApp pronto — quem manda a mensagem de fato é o lojista, clicando
 * "Enviar" no próprio WhatsApp (mesmo padrão do link de pedido, não há
 * envio automático). Se o lojista fechar sem enviar, a senha nova já foi
 * gravada; ele pode gerar outra a qualquer momento.
 */
export async function adminGenerateAndSendPasswordAction(customerId: string) {
  const user = await requireUser();
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId: user.tenantId },
    select: { name: true, whatsapp: true, phone: true, username: true },
  });
  if (!customer) return { error: "Cliente não encontrado." };
  if (!customer.username) return { error: "Este cliente não tem login na loja online." };

  const waPhone = customer.whatsapp || customer.phone;
  if (!waPhone) return { error: "Cliente sem WhatsApp/telefone cadastrado." };

  const newPassword = generateRandomPassword();
  const result = await adminSetCustomerPassword(user.tenantId, customerId, newPassword);
  if (!result.ok) return { error: result.error };

  const message = [
    `Olá, ${customer.name}! Sua senha de acesso à loja foi redefinida.`,
    "",
    `*Usuário:* @${customer.username}`,
    `*Nova senha:* ${newPassword}`,
    "",
    `Recomendamos trocar essa senha assim que entrar em "Minha conta".`,
  ].join("\n");

  revalidatePath(`/clientes/${customerId}`);
  return { success: true as const, whatsappLink: buildWhatsappLink(waPhone, message) };
}

/** Dados do candidato a "absorvido" mostrados na confirmação da mesclagem. */
export async function getCustomerMergeCandidateAction(id: string) {
  const user = await requireUser();
  if (!canMergeCustomers(user.role)) return null;

  const customer = await prisma.customer.findFirst({
    where: { id, tenantId: user.tenantId },
    select: {
      id: true,
      name: true,
      document: true,
      phone: true,
      creditBalance: true,
      totalSpent: true,
      username: true,
      _count: { select: { sales: true, orders: true, fiadoEntries: true } },
    },
  });
  if (!customer) return null;

  return {
    id: customer.id,
    name: customer.name,
    document: customer.document,
    phone: customer.phone,
    creditBalance: Number(customer.creditBalance),
    totalSpent: Number(customer.totalSpent),
    hasLogin: customer.username !== null,
    salesCount: customer._count.sales,
    ordersCount: customer._count.orders,
    fiadoCount: customer._count.fiadoEntries,
  };
}

/** Busca rápida usada pelo seletor de cliente no PDV. */
export async function searchCustomersAction(query: string) {
  const user = await requireUser();
  const term = query.trim();
  if (term.length < 2) return [];

  const customers = await prisma.customer.findMany({
    where: {
      tenantId: user.tenantId,
      OR: [
        { name: { contains: term, mode: "insensitive" } },
        { document: { contains: term, mode: "insensitive" } },
        { phone: { contains: term, mode: "insensitive" } },
        { eficazNumber: { contains: term, mode: "insensitive" } },
      ],
    },
    select: {
      id: true,
      name: true,
      document: true,
      phone: true,
      creditBalance: true,
      eficazNumber: true,
      creditoEficazAvailableAmount: true,
      creditoEficazBlocked: true,
    },
    orderBy: { name: "asc" },
    take: 10,
  });

  return customers.map((c) => ({
    ...c,
    creditBalance: Number(c.creditBalance),
    creditoEficazAvailableAmount: Number(c.creditoEficazAvailableAmount),
  }));
}

/** Lança um fiado manual (fora do PDV, ex.: produto entregue sem passar pela venda). Só ADMIN. */
export async function createFiadoEntryAction(customerId: string, input: CreateFiadoEntryInput) {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Seu perfil não tem permissão para lançar fiado." };
  }

  const parsed = createFiadoEntrySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId: user.tenantId },
    select: { id: true },
  });
  if (!customer) return { error: "Cliente não encontrado." };

  await createFiadoEntry(user.tenantId, {
    customerId,
    amount: parsed.data.amount,
    dueDate: parsed.data.dueDate,
    note: parsed.data.note || null,
    createdById: user.id,
  });

  revalidatePath(`/clientes/${customerId}`);
  return { success: true as const };
}

const FIADO_METHOD_LABELS: Record<FiadoReceiptMethod, string> = {
  CASH: "Dinheiro",
  PIX: "PIX",
  DEBIT: "Cartão de débito",
  CREDIT: "Cartão de crédito",
};

/**
 * Recebe um fiado: data/horário gravados na hora do clique, forma de
 * pagamento e caixa do dia (ver `receiveFiadoPayment`). Só ADMIN.
 */
export async function receiveFiadoPaymentAction(
  customerId: string,
  entryId: string,
  method: FiadoReceiptMethod
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Seu perfil não tem permissão para gerenciar fiado." };
  }

  const result = await receiveFiadoPayment(user.tenantId, entryId, { method, receivedById: user.id });
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "fiado.receive",
    entity: "FiadoEntry",
    entityId: entryId,
    description: `Recebeu fiado de ${formatBRL(result.amount)} em ${FIADO_METHOD_LABELS[method]}.`,
  });

  revalidatePath(`/clientes/${customerId}`);
  revalidatePath("/caixa");
  return { success: `Fiado de ${formatBRL(result.amount)} recebido em ${FIADO_METHOD_LABELS[method]}.` };
}

/** Volta um fiado recebido por engano pra pendente (só com o caixa do recebimento aberto). Só ADMIN. */
export async function revertFiadoPaymentAction(
  customerId: string,
  entryId: string
): Promise<{ error: string } | { success: string }> {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Seu perfil não tem permissão para gerenciar fiado." };
  }

  const result = await revertFiadoPayment(user.tenantId, entryId);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "fiado.revert",
    entity: "FiadoEntry",
    entityId: entryId,
    description: `Voltou para pendente um fiado de ${formatBRL(result.amount)} marcado como pago.`,
  });

  revalidatePath(`/clientes/${customerId}`);
  revalidatePath("/caixa");
  return { success: "Fiado voltou para pendente." };
}

/**
 * Concede crédito de loja manualmente (ex.: crédito positivo de um fiado). Só
 * ADMIN. Fica registrado (`ADJUSTED_ADD`, ver `grantManualStoreCredit`) e no
 * histórico de auditoria — ambos visíveis só pro Admin.
 */
export async function grantStoreCreditAction(customerId: string, input: GrantStoreCreditInput) {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Seu perfil não tem permissão para conceder crédito." };
  }

  const parsed = grantStoreCreditSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await grantManualStoreCredit(
    user.tenantId,
    customerId,
    parsed.data.amount,
    parsed.data.reason,
    user.id
  );
  if (!result.ok) return { error: result.error };

  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { name: true } });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "customer.credit_adjust",
    entity: "Customer",
    entityId: customerId,
    description: `Concedeu R$ ${parsed.data.amount} de crédito de loja para ${customer?.name ?? customerId}. Motivo: ${parsed.data.reason}`,
  });

  revalidatePath(`/clientes/${customerId}`);
  return { success: true as const };
}

/**
 * Zera o crédito de loja do cliente manualmente — ajuste administrativo, só
 * ADMIN. Fica registrado (`ADJUSTED_REMOVE`, ver `zeroCustomerStoreCredit`) e
 * no histórico de auditoria — ambos visíveis só pro Admin.
 */
export async function zeroStoreCreditAction(customerId: string, input: ZeroStoreCreditInput) {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Seu perfil não tem permissão para zerar crédito." };
  }

  const parsed = zeroStoreCreditSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await zeroCustomerStoreCredit(user.tenantId, customerId, parsed.data.reason, user.id);
  if (!result.ok) return { error: result.error };

  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { name: true } });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "customer.credit_adjust",
    entity: "Customer",
    entityId: customerId,
    description: `Zerou o crédito de loja de ${customer?.name ?? customerId}. Motivo: ${parsed.data.reason}`,
  });

  revalidatePath(`/clientes/${customerId}`);
  return { success: true as const };
}

/**
 * Corrige o valor do crédito gerado pelo cancelamento de uma venda — só
 * ADMIN. Fica no extrato (ajuste ligado à venda) e na auditoria.
 */
export async function editSaleCreditAction(movementId: string, input: EditSaleCreditInput) {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Só o Administrador pode editar crédito gerado por venda." };
  }

  const parsed = editSaleCreditSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await editSaleCancelCredit(
    user.tenantId,
    movementId,
    parsed.data.newAmount,
    parsed.data.reason,
    user.id
  );
  if (!result.ok) return { error: result.error };
  const { customerId } = result;

  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { name: true } });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "customer.credit_adjust",
    entity: "Customer",
    entityId: customerId,
    description: `Corrigiu o crédito da venda #${result.saleNumber} de ${customer?.name ?? customerId}: R$ ${result.before.toFixed(2)} → R$ ${result.after.toFixed(2)}. Motivo: ${parsed.data.reason}`,
  });

  revalidatePath(`/clientes/${customerId}`);
  return { success: true as const };
}

/** Apaga um crédito lançado errado — só ADMIN. Some do extrato; a auditoria guarda o que foi apagado. */
export async function deleteStoreCreditAction(movementId: string, input: ZeroStoreCreditInput) {
  const user = await requireUser();
  if (!canManageFiado(user.role)) {
    return { error: "Só o Administrador pode apagar crédito." };
  }

  const parsed = zeroStoreCreditSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  const result = await deleteStoreCredit(user.tenantId, movementId);
  if (!result.ok) return { error: result.error };

  const customer = await prisma.customer.findUnique({ where: { id: result.customerId }, select: { name: true } });
  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "customer.credit_adjust",
    entity: "Customer",
    entityId: result.customerId,
    description: `Apagou do extrato de ${customer?.name ?? result.customerId}: ${result.description}. Saiu R$ ${result.removed.toFixed(2)} do saldo. Motivo: ${parsed.data.reason}`,
  });

  revalidatePath(`/clientes/${result.customerId}`);
  return { success: true as const };
}

/**
 * Mescla `mergeId` dentro de `keepId` — vendas, pedidos, fiado, crédito de
 * loja, avaliações, contato de WhatsApp e login (quando só um dos dois tem)
 * passam pro `keepId`; `mergeId` é apagado. Irreversível, só ADMIN.
 */
export async function mergeCustomersAction(keepId: string, mergeId: string) {
  const user = await requireUser();
  if (!canMergeCustomers(user.role)) {
    return { error: "Seu perfil não tem permissão para mesclar cadastros de cliente." };
  }

  const result = await mergeCustomers(user.tenantId, keepId, mergeId);
  if (!result.ok) return { error: result.error };

  await recordAudit({
    tenantId: user.tenantId,
    userId: user.id,
    userName: user.name ?? user.email ?? "Usuário",
    action: "customer.merge",
    entity: "Customer",
    entityId: keepId,
    description: `Mesclou o cadastro "${result.mergedName}" (${mergeId}) em "${result.keptName}" (${keepId}). Crédito transferido: R$ ${result.creditTransferred}.${result.loginTransferred ? " Login transferido." : ""}`,
  });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${keepId}`);

  return { success: true as const, keptName: result.keptName, mergedName: result.mergedName };
}
