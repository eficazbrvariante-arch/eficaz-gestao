import { prisma } from "@/lib/prisma";
import { formatBRL, formatDate } from "@/lib/format";
import type { UserRole } from "@/generated/prisma/enums";
import { contactVariants, MIN_SEARCH_LENGTH, parseRecordNumber, searchScopeForRole } from "./search-scope";

export type SearchResult = {
  id: string;
  kind: "sale" | "order" | "repair" | "product" | "customer";
  title: string;
  detail: string;
  /** `null` = o perfil pode consultar, mas não abrir a tela. */
  href: string | null;
};

const PRODUCT_LIMIT = 8;
const CUSTOMER_LIMIT = 5;
const insensitive = "insensitive" as const;

export async function globalSearch(tenantId: string, role: UserRole, query: string): Promise<SearchResult[]> {
  const term = query.trim().slice(0, 80);
  const number = parseRecordNumber(term);
  // Um cupom pode ter um dígito só; texto precisa de pelo menos 2 letras.
  if (term.length < MIN_SEARCH_LENGTH && number === null) return [];

  const scope = searchScopeForRole(role);
  const searchText = term.length >= MIN_SEARCH_LENGTH;
  const words = term.split(/\s+/);
  const variants = contactVariants(term);
  const customerName = { select: { name: true } };
  const productSelect = { id: true, name: true, salePrice: true, stockQty: true, internalCode: true };
  const activeProduct = { tenantId, active: true };

  const [sale, order, repair, exactProduct, products, customers] = await Promise.all([
    scope.sales && number !== null
      ? prisma.sale.findFirst({
          where: { tenantId, number },
          select: { id: true, number: true, total: true, status: true, createdAt: true, customer: customerName },
        })
      : null,
    scope.orders && number !== null
      ? prisma.order.findFirst({
          where: { tenantId, number },
          select: { id: true, number: true, total: true, createdAt: true, customerName: true },
        })
      : null,
    scope.repairs && number !== null
      ? prisma.repairOrder.findFirst({
          where: { tenantId, number },
          select: { id: true, number: true, brand: true, model: true, customer: customerName },
        })
      : null,
    scope.products
      ? prisma.product.findFirst({
          where: { ...activeProduct, OR: [{ barcode: term }, { internalCode: term }] },
          select: productSelect,
        })
      : null,
    // Mesma regra do PDV: cada palavra em qualquer lugar, em qualquer ordem.
    scope.products && searchText
      ? prisma.product.findMany({
          where: {
            ...activeProduct,
            AND: words.map((word) => ({
              OR: [
                { name: { contains: word, mode: insensitive } },
                { internalCode: { contains: word, mode: insensitive } },
                { barcode: { contains: word, mode: insensitive } },
              ],
            })),
          },
          select: productSelect,
          orderBy: { name: "asc" },
          take: PRODUCT_LIMIT,
        })
      : [],
    scope.customers && searchText
      ? prisma.customer.findMany({
          where: {
            tenantId,
            OR: [
              { name: { contains: term, mode: insensitive } },
              { eficazNumber: { contains: term, mode: insensitive } },
              ...variants.flatMap((value) => [{ document: { contains: value } }, { phone: { contains: value } }]),
            ],
          },
          select: { id: true, name: true, phone: true },
          orderBy: { name: "asc" },
          take: CUSTOMER_LIMIT,
        })
      : [],
  ]);

  const toProduct = (product: NonNullable<typeof exactProduct>): SearchResult => ({
    id: product.id,
    kind: "product",
    title: product.name,
    detail: [formatBRL(product.salePrice), `${product.stockQty} un. em estoque`, product.internalCode]
      .filter(Boolean)
      .join(" · "),
    href: scope.openProducts ? `/produtos/${product.id}` : null,
  });

  const results: SearchResult[] = [];
  // Código exato (leitor) vem primeiro: é o que o Enter abre.
  if (exactProduct) results.push(toProduct(exactProduct));
  if (sale) {
    results.push({
      id: sale.id,
      kind: "sale",
      title: `Venda #${sale.number}`,
      detail: [
        formatBRL(sale.total),
        formatDate(sale.createdAt),
        sale.customer?.name ?? "Consumidor final",
        sale.status === "CANCELLED" && "Cancelada",
      ]
        .filter(Boolean)
        .join(" · "),
      href: `/vendas/${sale.id}`,
    });
  }
  if (order) {
    results.push({
      id: order.id,
      kind: "order",
      title: `Pedido online #${order.number}`,
      detail: [formatBRL(order.total), formatDate(order.createdAt), order.customerName].join(" · "),
      href: `/pedidos/${order.id}`,
    });
  }
  if (repair) {
    results.push({
      id: repair.id,
      kind: "repair",
      title: `OS #${repair.number}`,
      detail: [`${repair.brand} ${repair.model}`, repair.customer?.name].filter(Boolean).join(" · "),
      href: `/assistencia-tecnica/${repair.id}`,
    });
  }
  for (const product of products) if (product.id !== exactProduct?.id) results.push(toProduct(product));
  for (const customer of customers) {
    results.push({
      id: customer.id,
      kind: "customer",
      title: customer.name,
      detail: customer.phone || "Sem telefone",
      href: `/clientes/${customer.id}`,
    });
  }
  return results;
}
