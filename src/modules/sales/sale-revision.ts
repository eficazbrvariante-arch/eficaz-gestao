import {
  allocateSellerDiscountBudget,
  getSellerDiscountRule,
  isCapinhaCategory,
} from "@/lib/seller-discount-rules";

/**
 * Contas da edição de venda (`reviseSale`), sem banco: a tela mostra o novo
 * total com a mesma função que o servidor usa para valer.
 */

const CENT = 0.005;
const round2 = (value: number) => Math.round(value * 100) / 100;

export type RevisionLine = {
  itemId: string;
  productId: string;
  variantId: string | null;
  name: string;
  categoryName: string | null;
  quantity: number;
  unitPrice: number;
  discount: number;
};

/** Produto que entra no lugar de um item, sempre pelo preço da loja. */
export type RevisionProduct = Pick<
  RevisionLine,
  "productId" | "variantId" | "name" | "categoryName" | "unitPrice"
>;

export type RevisedLine = RevisionLine & { total: number; swapped: boolean };

export type RevisionResult =
  | { ok: true; lines: RevisedLine[]; subtotal: number; discount: number; total: number }
  | { ok: false; error: string };

const capinhaUnits = (lines: RevisionLine[]) =>
  lines.reduce((sum, line) => sum + (isCapinhaCategory(line) ? line.quantity : 0), 0);

export function reviseSaleLines(lines: RevisionLine[], swaps: Map<string, RevisionProduct>): RevisionResult {
  const next = lines.map((line) => {
    const product = swaps.get(line.itemId);
    const swapped =
      !!product && (product.productId !== line.productId || product.variantId !== line.variantId);
    return { ...line, ...(swapped ? product : {}), swapped };
  });

  // Desconto da película depende da capinha (ver `seller-discount-rules.ts`).
  const units = capinhaUnits(next);
  const lostCapinha = units < capinhaUnits(lines);
  const budget = allocateSellerDiscountBudget(
    next.map((line) => ({ key: line.itemId, name: line.name, unitPrice: line.unitPrice, quantity: line.quantity })),
    units
  );

  const revised: RevisedLine[] = [];
  for (const line of next) {
    const gross = round2(line.unitPrice * line.quantity);
    const rule = getSellerDiscountRule(line.name, line.unitPrice);
    const allowed = rule ? round2((budget.get(line.itemId) ?? 0) * rule.maxDiscountPerUnit) : 0;
    let discount = line.discount;
    if (line.swapped) {
      // O desconto não passa para outro produto, a não ser película por película do combo.
      discount = round2(Math.min(discount, allowed, gross));
    } else if (rule && lostCapinha && discount > allowed + CENT) {
      return {
        ok: false,
        error: `"${line.name}" está com o desconto da capinha. Troque por outra capinha ou cancele a venda e faça de novo.`,
      };
    }
    revised.push({ ...line, discount, total: round2(gross - discount) });
  }

  const subtotal = round2(revised.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0));
  const discount = round2(revised.reduce((sum, line) => sum + line.discount, 0));
  return { ok: true, lines: revised, subtotal, discount, total: round2(subtotal - discount) };
}

/** Formas que só mudam o registro. As outras mexem no saldo do cliente e ficam de fora. */
export const REVISABLE_METHODS = ["CASH", "PIX", "DEBIT", "CREDIT"] as const;
export type RevisableMethod = (typeof REVISABLE_METHODS)[number];

/** Por que esta venda não pode ser editada, ou `null` se pode. */
export function saleRevisionBlock(sale: {
  status: string;
  registerStatus: string;
  methods: string[];
  total: number;
  convenioDiscount: number;
  commissionPaid: boolean;
}): string | null {
  if (sale.status !== "COMPLETED") return "Venda cancelada não pode ser editada.";
  if (sale.registerStatus !== "OPEN") return "O caixa desta venda já foi fechado. Não dá mais para editar.";
  if (sale.methods.some((method) => !(REVISABLE_METHODS as readonly string[]).includes(method))) {
    return "Esta venda tem fiado, crédito de loja ou Crédito Eficaz. Para mudar, cancele e faça de novo.";
  }
  if (sale.convenioDiscount > 0) return "Esta venda tem benefício de convênio. Para mudar, cancele e faça de novo.";
  if (sale.total <= 0) return "Venda sem valor a pagar não pode ser editada.";
  if (sale.commissionPaid) return "A comissão desta venda já foi paga. Não dá mais para editar.";
  return null;
}
