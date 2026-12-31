import type { Prisma } from "@/generated/prisma/client";

export const ALREADY_DONE = "Este registro já foi gravado. Atualize a tela e confira antes de repetir.";

/**
 * Reserva a chave do envio dentro da transação: o segundo clique (ou a internet
 * que caiu e voltou) encontra a chave e não grava de novo. Se a operação falhar,
 * a chave some junto e dá para tentar outra vez. Devolve `false` se já foi usada.
 */
export async function claimOperation(tx: Prisma.TransactionClient, tenantId: string, key: string | undefined) {
  if (!key) return true;
  const { count } = await tx.operationKey.createMany({ data: { tenantId, key: key.slice(0, 80) }, skipDuplicates: true });
  return count === 1;
}
