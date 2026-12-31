/**
 * Procura diferenças em acertos e vendas antigas de expositores e motoboys.
 * SÓ LÊ: roda numa transação READ ONLY e não corrige nada. Serve antes e
 * depois da migration `blindagem` (não usa coluna nova direto).
 *
 * Uso: npx tsx --env-file=<arquivo .env> scripts/divergencias-expositores.mts <subdominio>
 */
import { prisma } from "@/lib/prisma";

const subdomain = process.argv[2];
if (!subdomain) throw new Error("Informe o subdomínio da empresa.");

type Row = { quem: string; operacao: string; registrado: unknown; esperado: unknown };
const CHANNEL = `coalesce(to_jsonb(r)->>'channel', 'DISPLAY')`;
const ACTIVE = `(to_jsonb(s)->>'undoneAt') is null`;
const WHO = `coalesce(r.name, 'sem representante') || ' (' || d.code || ')'`;
const SETTLEMENT = `from display_settlements s join displays d on d.id = s."displayId" left join resellers r on r.id = s."resellerId"
  where s."tenantId" = $1 and ${ACTIVE}`;
const SALE = `from reseller_sales v join displays d on d.id = v."displayId" join resellers r on r.id = v."resellerId"
  where v."tenantId" = $1 and v.status = 'COMPLETED'`;
const ACERTO = `'acerto de ' || to_char(s."createdAt" - interval '3 hours', 'DD/MM/YYYY HH24:MI')`;
const VENDA = `'venda nº ' || v.number || ' de ' || to_char(v."createdAt" - interval '3 hours', 'DD/MM/YYYY')`;

const CHECKS: { causa: string; proposta: string; sql: string }[] = [
  {
    causa: "Total da venda diferente da soma dos itens", proposta: "Conferir a venda com o representante",
    sql: `select ${WHO} quem, ${VENDA} operacao, v.total registrado, i.soma esperado ${SALE.replace("where", `join (select "saleId", sum(quantity * "unitPrice") soma from reseller_sale_items group by 1) i on i."saleId" = v.id where`)} and v.total <> i.soma`,
  },
  {
    causa: "Parte da Eficaz BR diferente da soma dos itens", proposta: "Conferir o repasse de cada item da venda",
    sql: `select ${WHO} quem, ${VENDA} operacao, v."transferTotal" registrado, i.soma esperado ${SALE.replace("where", `join (select "saleId", sum(quantity * "transferPrice") soma from reseller_sale_items group by 1) i on i."saleId" = v.id where`)} and v."transferTotal" <> i.soma`,
  },
  {
    causa: "Valor do acerto não fecha: vendido − ganho + perdas cobradas", proposta: "Rever o acerto com o representante",
    sql: `select ${WHO} quem, ${ACERTO} operacao, s."netAmount" registrado, s."grossAmount" - s."commissionAmount" + s."lossesCharged" esperado ${SETTLEMENT} and ${CHANNEL} = 'DISPLAY' and s."netAmount" <> s."grossAmount" - s."commissionAmount" + s."lossesCharged"`,
  },
  {
    causa: "Recebido no acerto diferente da soma dos pagamentos", proposta: "Conferir os recebimentos do acerto",
    sql: `select ${WHO} quem, ${ACERTO} operacao, s."paidAmount" registrado, coalesce((select sum(p.amount) from settlement_payments p where p."settlementId" = s.id), 0) esperado ${SETTLEMENT} and ${CHANNEL} = 'DISPLAY' and s."paidAmount" <> coalesce((select sum(p.amount) from settlement_payments p where p."settlementId" = s.id), 0)`,
  },
  {
    causa: "Acerto marcado como quitado, mas falta valor", proposta: "Decidir se cobra ou se perdoa a diferença",
    sql: `select ${WHO} quem, ${ACERTO} operacao, s."paidAmount" registrado, s."netAmount" esperado ${SETTLEMENT} and ${CHANNEL} = 'DISPLAY' and s."paidAt" is not null and s."paidAmount" < s."netAmount"`,
  },
  {
    causa: "Acerto vale menos que as vendas ligadas a ele", proposta: "Conferir as vendas do acerto",
    sql: `select ${WHO} quem, ${ACERTO} operacao, s."grossAmount" registrado, x.soma esperado ${SETTLEMENT.replace("where", `join (select "settlementId", sum(total) soma from reseller_sales where status = 'COMPLETED' group by 1) x on x."settlementId" = s.id where`)} and s."grossAmount" < x.soma`,
  },
  {
    causa: "Cartão de vendas acertadas não virou abatimento (dinheiro já caiu na loja)", proposta: "Conferir se o valor foi abatido de outra forma",
    sql: `select r.name quem, 'todas as vendas no cartão já acertadas' operacao, coalesce(p.soma, 0) registrado, c.soma esperado
      from resellers r join (select "resellerId", sum(total) soma from reseller_sales where status = 'COMPLETED' and "paymentMethod" in ('DEBIT', 'CREDIT') and "settlementId" is not null group by 1) c on c."resellerId" = r.id
      left join (select s."resellerId", sum(p.amount) soma from settlement_payments p join display_settlements s on s.id = p."settlementId" where p."paymentMethod" in ('DEBIT', 'CREDIT') and ${ACTIVE} group by 1) p on p."resellerId" = r.id
      where r."tenantId" = $1 and ${CHANNEL} = 'DISPLAY' and coalesce(p.soma, 0) < c.soma`,
  },
  {
    causa: "Estoque negativo no ponto", proposta: "Contar a mercadoria do ponto",
    sql: `select ${WHO} quem, pr.name operacao, i.quantity registrado, 0 esperado from display_items i join displays d on d.id = i."displayId" join products pr on pr.id = i."productId" left join resellers r on r.id = d."resellerId" where d."tenantId" = $1 and i.quantity < 0`,
  },
  {
    causa: "Pessoa ou ponto encerrado ainda com mercadoria", proposta: "Recolher a mercadoria ou reativar",
    sql: `select ${WHO} quem, 'unidades no ponto' operacao, sum(i.quantity) registrado, 0 esperado from display_items i join displays d on d.id = i."displayId" left join resellers r on r.id = d."resellerId" where d."tenantId" = $1 and i.quantity > 0 and (d.status::text = 'RETIRED' or r.status::text = 'INACTIVE') group by r.name, d.code`,
  },
  {
    causa: "Venda sem custo gravado (o resultado usa o custo de hoje)", proposta: "Só informativo: não preencher sem prova",
    sql: `select ${WHO} quem, 'unidades vendidas sem custo da época' operacao, sum(i.quantity) registrado, 0 esperado ${SALE.replace("where", `join reseller_sale_items i on i."saleId" = v.id where`)} and coalesce(i."costPrice", 0) = 0 group by r.name, d.code`,
  },
  {
    causa: "Duas vendas iguais no mesmo minuto (possível repetição)", proposta: "Perguntar ao representante se foram duas",
    sql: `select ${WHO} quem, ${VENDA} operacao, 2 registrado, 1 esperado ${SALE} and exists (select 1 from reseller_sales o where o."displayId" = v."displayId" and o.id <> v.id and o.status = 'COMPLETED' and o.total = v.total and o."paymentMethod" = v."paymentMethod" and v."createdAt" - o."createdAt" between interval '0' and interval '60 seconds')`,
  },
];

const tenant = await prisma.tenant.findFirstOrThrow({ where: { subdomain }, select: { id: true, name: true } });
let found = 0;
await prisma.$transaction(
  async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    for (const check of CHECKS) {
      const rows = await tx.$queryRawUnsafe<Row[]>(check.sql, tenant.id);
      console.log(`${rows.length ? "ATENÇÃO" : "ok"} | ${check.causa}: ${rows.length}`);
      for (const r of rows) {
        found++;
        const [a, b] = [Number(r.registrado), Number(r.esperado)];
        console.log(`   ${r.quem} | ${r.operacao} | registrado ${a} | esperado ${b} | diferença ${Math.round((a - b) * 100) / 100} | proposta: ${check.proposta}`);
      }
    }
  },
  { timeout: 60_000, maxWait: 10_000 }
);
console.log(`${tenant.name}: ${found} linha(s) para olhar. Nada foi alterado.`);
process.exit(0);
