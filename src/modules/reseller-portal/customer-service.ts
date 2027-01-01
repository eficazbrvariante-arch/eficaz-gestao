import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { todayISO } from "@/lib/format";
import {
  CUSTOMER_CONSENT_TEXT,
  normalizeCustomerPhone,
  resellerCustomerSchema,
  type ResellerCustomerInput,
} from "@/lib/validations/display";
import { round2 } from "@/modules/displays/transfer";

/**
 * Clientes do representante (cadastro opcional no PDV do portal).
 *
 * Isolamento: tudo filtra por `tenantId` + `resellerId` da sessão — um
 * representante nunca vê cliente de outro. Minimização: no PDV (atendimento,
 * sem PIN) a busca pelo telefone devolve só id e nome; histórico, total
 * comprado e dados de contato ficam no administrativo (com PIN).
 */

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Busca exata pelo telefone (PDV). Só o necessário para ligar à venda. */
export async function findCustomerByPhone(tenantId: string, resellerId: string, rawPhone: string) {
  const phone = normalizeCustomerPhone(rawPhone);
  if (!phone) return null;
  return prisma.resellerCustomer.findFirst({
    where: { tenantId, resellerId, phone },
    select: { id: true, name: true },
  });
}

/** Cadastro rápido (PDV) — telefone já cadastrado devolve o mesmo cliente. */
export async function createResellerCustomer(
  tenantId: string,
  resellerId: string,
  input: ResellerCustomerInput
): Promise<Result<{ id: string; name: string; created: boolean }>> {
  const parsed = resellerCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { consent: _consent, ...data } = parsed.data;
  void _consent;

  const existing = await prisma.resellerCustomer.findFirst({
    where: { tenantId, resellerId, phone: data.phone },
    select: { id: true, name: true },
  });
  if (existing) return { ok: true, data: { ...existing, created: false } };

  try {
    const customer = await prisma.resellerCustomer.create({
      data: {
        tenantId,
        resellerId,
        ...data,
        birthDay: data.birthDay ?? null,
        birthMonth: data.birthMonth ?? null,
        instagram: data.instagram ?? null,
        consentAt: new Date(),
        consentText: CUSTOMER_CONSENT_TEXT,
      },
      select: { id: true, name: true },
    });
    return { ok: true, data: { ...customer, created: true } };
  } catch (error) {
    // Dois cadastros do mesmo telefone ao mesmo tempo: fica o primeiro.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const again = await prisma.resellerCustomer.findFirst({
        where: { tenantId, resellerId, phone: data.phone },
        select: { id: true, name: true },
      });
      if (again) return { ok: true, data: { ...again, created: false } };
    }
    throw error;
  }
}

/** Edição pelo administrativo. Renova o consentimento com o texto atual. */
export async function updateResellerCustomer(
  tenantId: string,
  resellerId: string,
  customerId: string,
  input: ResellerCustomerInput
): Promise<Result<{ id: string; name: string }>> {
  const parsed = resellerCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { consent: _consent, ...data } = parsed.data;
  void _consent;

  const current = await prisma.resellerCustomer.findFirst({ where: { id: customerId, tenantId, resellerId } });
  if (!current) return { ok: false, error: "Cliente não encontrado." };
  const clash = await prisma.resellerCustomer.findFirst({
    where: { tenantId, resellerId, phone: data.phone, id: { not: customerId } },
    select: { name: true },
  });
  if (clash) return { ok: false, error: `Este telefone já é do cliente ${clash.name}.` };

  const updated = await prisma.resellerCustomer.update({
    where: { id: current.id },
    data: {
      ...data,
      birthDay: data.birthDay ?? null,
      birthMonth: data.birthMonth ?? null,
      instagram: data.instagram ?? null,
      consentAt: new Date(),
      consentText: CUSTOMER_CONSENT_TEXT,
    },
    select: { id: true, name: true },
  });
  return { ok: true, data: updated };
}

/**
 * Liga (ou tira, com `null`) o cliente de uma venda já feita. Venda e cliente
 * precisam ser do mesmo representante; venda cancelada não muda.
 */
export async function setSaleCustomer(
  tenantId: string,
  resellerId: string,
  saleId: string,
  customerId: string | null
): Promise<Result<{ firstName: string | null }>> {
  const customer = customerId
    ? await prisma.resellerCustomer.findFirst({ where: { id: customerId, tenantId, resellerId }, select: { id: true, name: true } })
    : null;
  if (customerId && !customer) return { ok: false, error: "Cliente não encontrado. Busque pelo telefone de novo." };
  const { count } = await prisma.resellerSale.updateMany({
    where: { id: saleId, tenantId, resellerId, status: "COMPLETED" },
    data: { customerId: customer?.id ?? null },
  });
  if (count === 0) return { ok: false, error: "Esta venda não foi encontrada ou está cancelada." };
  return { ok: true, data: { firstName: customer?.name.trim().split(" ")[0] ?? null } };
}

/**
 * Exclui o cliente a pedido dele (LGPD). As vendas continuam no histórico,
 * sem o vínculo com a pessoa.
 */
export async function deleteResellerCustomer(
  tenantId: string,
  resellerId: string,
  customerId: string
): Promise<Result<{ name: string }>> {
  const current = await prisma.resellerCustomer.findFirst({
    where: { id: customerId, tenantId, resellerId },
    select: { id: true, name: true },
  });
  if (!current) return { ok: false, error: "Cliente não encontrado." };
  await prisma.resellerCustomer.delete({ where: { id: current.id } });
  return { ok: true, data: { name: current.name } };
}

// ---------------------------------------------------------------- Relacionamento (administrativo)

export type CustomerFilter = "ranking" | "aniversariantes" | "inativos30" | "inativos60" | "inativos90";

export type CustomerRow = {
  id: string;
  name: string;
  phone: string;
  instagram: string | null;
  birthDay: number | null;
  birthMonth: number | null;
  acceptsWhatsapp: boolean;
  acceptsPromotions: boolean;
  createdAt: Date;
  purchases: number;
  totalSpent: number;
  lastPurchaseAt: Date | null;
  /** Dias entre compras, em média (precisa de 2 compras ou mais). */
  everyDays: number | null;
  daysSinceLast: number | null;
};

/** Dia e mês de hoje no fuso da loja. */
export function todayDayMonth(now = new Date()) {
  const [, month, day] = todayISO(now).split("-").map(Number);
  return { day, month };
}

/**
 * Clientes com os números de compra (só vendas concluídas, sem cancelar).
 * `ranking`: maior total comprado primeiro; `aniversariantes`: dia de hoje;
 * `inativosN`: última compra (ou cadastro, se nunca comprou) há N dias ou mais.
 */
export async function listResellerCustomers(
  tenantId: string,
  resellerId: string,
  filter: CustomerFilter = "ranking",
  now = new Date()
): Promise<CustomerRow[]> {
  const today = todayDayMonth(now);
  const customers = await prisma.resellerCustomer.findMany({
    where: {
      tenantId,
      resellerId,
      ...(filter === "aniversariantes" ? { birthDay: today.day, birthMonth: today.month } : {}),
    },
    orderBy: { name: "asc" },
  });
  if (customers.length === 0) return [];

  const stats = await prisma.resellerSale.groupBy({
    by: ["customerId"],
    where: { tenantId, resellerId, status: "COMPLETED", customerId: { in: customers.map((c) => c.id) } },
    _sum: { total: true },
    _count: { _all: true },
    _min: { createdAt: true },
    _max: { createdAt: true },
  });
  const byCustomer = new Map(stats.map((s) => [s.customerId, s]));

  const rows = customers.map((c): CustomerRow => {
    const s = byCustomer.get(c.id);
    const purchases = s?._count._all ?? 0;
    const first = s?._min.createdAt ?? null;
    const last = s?._max.createdAt ?? null;
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      instagram: c.instagram,
      birthDay: c.birthDay,
      birthMonth: c.birthMonth,
      acceptsWhatsapp: c.acceptsWhatsapp,
      acceptsPromotions: c.acceptsPromotions,
      createdAt: c.createdAt,
      purchases,
      totalSpent: round2(Number(s?._sum.total ?? 0)),
      lastPurchaseAt: last,
      everyDays:
        purchases >= 2 && first && last ? Math.max(1, Math.round((last.getTime() - first.getTime()) / DAY_MS / (purchases - 1))) : null,
      daysSinceLast: last ? Math.floor((now.getTime() - last.getTime()) / DAY_MS) : null,
    };
  });

  const inactiveDays = filter === "inativos30" ? 30 : filter === "inativos60" ? 60 : filter === "inativos90" ? 90 : null;
  if (inactiveDays) {
    return rows
      .filter((r) => {
        const since = r.lastPurchaseAt ?? r.createdAt;
        return now.getTime() - since.getTime() >= inactiveDays * DAY_MS;
      })
      .sort((a, b) => (a.lastPurchaseAt?.getTime() ?? 0) - (b.lastPurchaseAt?.getTime() ?? 0));
  }
  if (filter === "ranking") {
    return rows.sort((a, b) => b.totalSpent - a.totalSpent || b.purchases - a.purchases || a.name.localeCompare(b.name));
  }
  return rows;
}

/** Ficha do cliente: dados, números e as compras (mais recentes primeiro). */
export async function getResellerCustomer(tenantId: string, resellerId: string, customerId: string) {
  const customer = await prisma.resellerCustomer.findFirst({
    where: { id: customerId, tenantId, resellerId },
    include: {
      sales: {
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { items: { select: { name: true, quantity: true } } },
      },
    },
  });
  if (!customer) return null;
  const completed = customer.sales.filter((s) => s.status === "COMPLETED");
  const totalSpent = round2(completed.reduce((acc, s) => acc + Number(s.total), 0));
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    instagram: customer.instagram,
    birthDay: customer.birthDay,
    birthMonth: customer.birthMonth,
    acceptsWhatsapp: customer.acceptsWhatsapp,
    acceptsPromotions: customer.acceptsPromotions,
    consentAt: customer.consentAt,
    createdAt: customer.createdAt,
    purchases: completed.length,
    totalSpent,
    averageTicket: completed.length > 0 ? round2(totalSpent / completed.length) : 0,
    lastPurchaseAt: completed[0]?.createdAt ?? null,
    sales: customer.sales.map((s) => ({
      id: s.id,
      number: s.number,
      createdAt: s.createdAt,
      status: s.status,
      total: Number(s.total),
      discountTotal: Number(s.discountTotal),
      items: s.items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
    })),
  };
}

/** Só a contagem (para a loja): dados pessoais ficam com o representante. */
export async function countResellerCustomers(tenantId: string, resellerId: string) {
  return prisma.resellerCustomer.count({ where: { tenantId, resellerId } });
}
