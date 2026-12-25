"use server";

import { requireUser } from "@/lib/session";
import { globalSearch, type SearchResult } from "@/modules/search/global-search-service";

/** Busca geral da barra de cima. O perfil vem da sessão, nunca do navegador. */
export async function globalSearchAction(query: string): Promise<SearchResult[]> {
  const user = await requireUser();
  if (typeof query !== "string") return [];
  return globalSearch(user.tenantId, user.role, query);
}
