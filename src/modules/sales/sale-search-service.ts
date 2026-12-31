import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { ACCENTED, PLAIN, type SaleSearchTerm } from "./sale-search";

/** Quantas vendas (e quantas OS) a busca mostra, das mais novas para as mais antigas. */
export const SALE_SEARCH_LIMIT = 100;

const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
const plain = (column: Prisma.Sql) => Prisma.sql`translate(lower(coalesce(${column}, '')), ${ACCENTED}, ${PLAIN})`;
const digitsOf = (column: Prisma.Sql) => Prisma.sql`regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g')`;

function customerHasDigits(digits: string) {
  const like = contains(digits);
  return Prisma.sql`(${digitsOf(Prisma.sql`c.phone`)} LIKE ${like}
    OR ${digitsOf(Prisma.sql`c.whatsapp`)} LIKE ${like}
    OR ${digitsOf(Prisma.sql`c.document`)} LIKE ${like})`;
}

function saleCondition(term: SaleSearchTerm): Prisma.Sql | null {
  switch (term.kind) {
    case "number":
      return term.onlyOs ? null : Prisma.sql`s.number = ${term.number}`;
    case "amount":
      return Prisma.sql`s.total = ${term.amount}::numeric`;
    case "digits":
      return Prisma.sql`(${customerHasDigits(term.digits)} OR EXISTS (
        SELECT 1 FROM "sale_items" i JOIN "products" p ON p.id = i."productId"
        LEFT JOIN "product_variants" v ON v.id = i."variantId"
        WHERE i."saleId" = s.id AND (p.barcode = ${term.digits} OR v.barcode = ${term.digits})))`;
    case "words":
      return Prisma.join(
        term.words.map((word) => {
          const like = contains(word);
          return Prisma.sql`(${plain(Prisma.sql`c.name`)} LIKE ${like} OR ${plain(Prisma.sql`u.name`)} LIKE ${like}
            OR EXISTS (SELECT 1 FROM "sale_items" i WHERE i."saleId" = s.id AND ${plain(Prisma.sql`i."nameSnapshot"`)} LIKE ${like}))`;
        }),
        " AND "
      );
  }
}

function osCondition(term: SaleSearchTerm): Prisma.Sql {
  switch (term.kind) {
    case "number":
      return Prisma.sql`o.number = ${term.number}`;
    case "amount":
      return Prisma.sql`p.amount = ${term.amount}::numeric`;
    case "digits":
      return Prisma.sql`(${customerHasDigits(term.digits)} OR ${digitsOf(Prisma.sql`o.imei`)} = ${term.digits})`;
    case "words":
      return Prisma.join(
        term.words.map((word) => {
          const like = contains(word);
          return Prisma.sql`(${plain(Prisma.sql`c.name`)} LIKE ${like} OR ${plain(Prisma.sql`u.name`)} LIKE ${like}
            OR ${plain(Prisma.sql`o.brand`)} LIKE ${like} OR ${plain(Prisma.sql`o.model`)} LIKE ${like})`;
        }),
        " AND "
      );
  }
}

/**
 * Vendas (e recebimentos de OS) de qualquer dia que batem com a busca. Quem
 * chama confere a permissão antes (`canViewAllSales`). Devolve só os ids: a
 * tela carrega as linhas do mesmo jeito que na lista por período.
 */
export async function searchSaleIds(
  tenantId: string,
  term: SaleSearchTerm,
  options: { status?: "COMPLETED" | "CANCELLED"; includeOs: boolean }
): Promise<{ saleIds: string[]; osPaymentIds: string[]; hasMore: boolean }> {
  const take = SALE_SEARCH_LIMIT + 1;
  const saleWhere = saleCondition(term);
  const [sales, payments] = await Promise.all([
    saleWhere
      ? prisma.$queryRaw<{ id: string }[]>`
          SELECT s.id FROM "sales" s
          LEFT JOIN "customers" c ON c.id = s."customerId"
          JOIN "users" u ON u.id = s."sellerId"
          WHERE s."tenantId" = ${tenantId}
            ${options.status ? Prisma.sql`AND s.status::text = ${options.status}` : Prisma.empty}
            AND ${saleWhere}
          ORDER BY s."createdAt" DESC LIMIT ${take}`
      : [],
    options.includeOs
      ? prisma.$queryRaw<{ id: string }[]>`
          SELECT p.id FROM "repair_order_payments" p
          JOIN "repair_orders" o ON o.id = p."repairOrderId"
          LEFT JOIN "customers" c ON c.id = o."customerId"
          JOIN "users" u ON u.id = o."sellerId"
          WHERE p."tenantId" = ${tenantId} AND o.status::text <> 'CANCELLED'
            AND ${osCondition(term)}
          ORDER BY p."createdAt" DESC LIMIT ${take}`
      : [],
  ]);
  const ids = (rows: { id: string }[]) => rows.slice(0, SALE_SEARCH_LIMIT).map((row) => row.id);
  return {
    saleIds: ids(sales),
    osPaymentIds: ids(payments),
    hasMore: sales.length > SALE_SEARCH_LIMIT || payments.length > SALE_SEARCH_LIMIT,
  };
}
