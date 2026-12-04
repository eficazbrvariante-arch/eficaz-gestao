/**
 * Corrige as faixas de comissão de 12/2026 (pedido do dono em 03/12/2026):
 *   Prata  R$ 0,00      a R$ 15.000,00 — 1%    (até R$ 150,00)
 *   Bronze R$ 15.000,00 a R$ 23.000,00 — 1,5%  (até R$ 120,00)
 *   Ouro   R$ 23.000,00 a R$ 24.071,00 — 2,8%  (até R$ 29,99)
 * Teto: R$ 299,99 por mês, alcançado com R$ 24.071,00 em vendas.
 *
 * A tela trava as faixas do mês em andamento (de propósito), por isso a
 * correção é feita aqui, uma vez, só no conjunto de 12/2026. Janeiro/2027 em
 * diante o dono configura pela própria tela ("Faixas a partir de 01/2027").
 * Comissões já pagas ou aprovadas NÃO são alteradas — só listadas.
 *
 * Uso:
 *   npx tsx scripts/comissao-faixas-dez2026.mts --loja <subdominio>              → só mostra
 *   npx tsx scripts/comissao-faixas-dez2026.mts --loja <subdominio> --confirmar  → aplica
 * Sem --loja: lista as lojas com faixas configuradas e não altera nada.
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local", quiet: true });
loadEnv({ quiet: true });
const { prisma } = await import("../src/lib/prisma");
const { monthRange } = await import("../src/lib/format");

const MONTH = "2026-12-01";
const NEW_TIERS = [
  { name: "Prata", order: 0, minAmount: 0, maxAmount: 15000, percent: 1, active: true },
  { name: "Bronze", order: 1, minAmount: 15000, maxAmount: 23000, percent: 1.5, active: true },
  { name: "Ouro", order: 2, minAmount: 23000, maxAmount: 24071, percent: 2.8, active: true },
];
const NEW_TIERS_TEXT = NEW_TIERS.map(
  (t) => `${t.name} R$ ${t.minAmount} a R$ ${t.maxAmount} — ${t.percent}%`
).join(" · ");

const args = process.argv.slice(2);
const confirmar = args.includes("--confirmar");
const lojaIdx = args.indexOf("--loja");
const loja = lojaIdx >= 0 ? args[lojaIdx + 1] : undefined;
const { start: monthStart } = monthRange(MONTH);

const fmt = (n: unknown) => (n === null ? "sem teto" : `R$ ${Number(n).toFixed(2).replace(".", ",")}`);

async function describeSets(tenantId: string) {
  const sets = await prisma.commissionTierSet.findMany({
    where: { tenantId },
    include: { tiers: { orderBy: { order: "asc" } } },
    orderBy: { validFrom: "asc" },
  });
  for (const s of sets) {
    console.log(`  conjunto desde ${s.validFrom.toISOString().slice(0, 10)} (id ${s.id})`);
    for (const t of s.tiers) {
      console.log(
        `    - ${t.name}: ${fmt(t.minAmount)} a ${fmt(t.maxAmount)} — ${Number(t.percent)}%${t.active ? "" : " (inativa)"}`
      );
    }
  }
  return sets;
}

if (!loja) {
  const tenants = await prisma.tenant.findMany({
    where: { commissionTierSets: { some: {} } },
    select: { name: true, subdomain: true, id: true },
  });
  console.log("Lojas com faixas de comissão configuradas:");
  for (const t of tenants) {
    console.log(`\n${t.name} (--loja ${t.subdomain})`);
    await describeSets(t.id);
  }
  console.log("\nNada foi alterado. Rode de novo com --loja <subdominio>.");
  await prisma.$disconnect();
  process.exit(0);
}

const tenant = await prisma.tenant.findUnique({ where: { subdomain: loja }, select: { id: true, name: true } });
if (!tenant) {
  console.error(`Loja "${loja}" não encontrada.`);
  process.exit(1);
}
console.log(`Loja: ${tenant.name}\n\nFaixas hoje:`);
const sets = await describeSets(tenant.id);

const effective = await prisma.commissionTierSet.findFirst({
  where: { tenantId: tenant.id, validFrom: { lte: monthStart } },
  orderBy: { validFrom: "desc" },
  select: { id: true, validFrom: true },
});
const decSet = sets.find((s) => s.validFrom.getTime() === monthStart.getTime()) ?? null;

const snapshots = await prisma.commissionMonthlySnapshot.findMany({
  where: { tenantId: tenant.id, month: { gte: monthStart } },
  include: { user: { select: { name: true } } },
});
const paid = await prisma.commissionPaymentSale.findMany({
  where: { tenantId: tenant.id, sale: { createdAt: { gte: monthStart } } },
  select: { amount: true, userId: true },
});
const admin = await prisma.user.findFirst({
  where: { tenantId: tenant.id, role: "ADMIN", active: true, mergedIntoId: null },
  orderBy: { createdAt: "asc" },
  select: { id: true, name: true },
});

console.log(`\nDezembro/2026 hoje usa o conjunto desde ${effective?.validFrom.toISOString().slice(0, 10) ?? "(nenhum — % padrão da loja)"}.`);
console.log("\nO que vai ser feito:");
console.log(
  decSet
    ? `  - conjunto de 12/2026 (id ${decSet.id}): trocar as faixas por ${NEW_TIERS_TEXT}`
    : `  - criar conjunto de 12/2026 com ${NEW_TIERS_TEXT} (autor: ${admin?.name ?? "?"})`
);
console.log("  - meses seguintes (01/2027 em diante): não mexe — configure pela tela.");
console.log(`\nComissões aprovadas (congeladas) de 12/2026 em diante: ${snapshots.length}`);
for (const s of snapshots) console.log(`  - ${s.user.name}: ${fmt(s.totalCommission)} (${s.month.toISOString().slice(0, 7)})`);
const paidTotal = paid.reduce((sum, p) => sum + Number(p.amount), 0);
console.log(`Vendas de dezembro com comissão já paga: ${paid.length} (total ${fmt(paidTotal)}) — não serão alteradas.`);

if (!confirmar) {
  console.log("\nNada foi alterado. Rode de novo com --confirmar para aplicar.");
  await prisma.$disconnect();
  process.exit(0);
}
if (!decSet && !admin) {
  console.error("Sem administrador ativo para registrar como autor do conjunto.");
  process.exit(1);
}

await prisma.$transaction(async (tx) => {
  const tierSetId =
    decSet?.id ??
    (
      await tx.commissionTierSet.create({
        data: { tenantId: tenant.id, validFrom: monthStart, createdById: admin!.id },
      })
    ).id;
  await tx.commissionTier.deleteMany({ where: { tierSetId } });
  await tx.commissionTier.createMany({ data: NEW_TIERS.map((t) => ({ ...t, tierSetId })) });
});

console.log("\nAplicado. Faixas agora:");
await describeSets(tenant.id);
await prisma.$disconnect();
