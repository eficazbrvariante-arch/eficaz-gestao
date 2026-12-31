import { formatBRL } from "@/lib/format";
import type { getResellerAdminOverview } from "@/modules/reseller-portal/pdv-service";

/** Explica o "a repassar": de onde vem e o que já foi descontado. */
export function pendingHint(pending: Awaited<ReturnType<typeof getResellerAdminOverview>>["pending"]) {
  if (pending.credit > 0) return `A Eficaz BR te deve ${formatBRL(pending.credit)} de comissão`;
  const parts = [`${formatBRL(pending.unsettledTransfer)} de ${pending.unsettledSales} venda(s) sem acerto`];
  if (pending.settledUnpaid > 0) parts.push(`+ ${formatBRL(pending.settledUnpaid)} de acertos em aberto`);
  if (pending.card > 0) parts.push(`− ${formatBRL(pending.card)} do cartão, que já caiu na loja`);
  if (pending.paidAhead > 0) parts.push(`− ${formatBRL(pending.paidAhead)} que você já entregou`);
  return parts.join(" ");
}
