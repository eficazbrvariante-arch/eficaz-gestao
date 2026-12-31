import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Transação para operações com várias gravações (venda, carga, acerto). O prazo
 * padrão do Prisma (5 s) estourava com o banco lento e a operação inteira dava erro.
 */
export function longTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { timeout: 20_000, maxWait: 10_000 });
}
