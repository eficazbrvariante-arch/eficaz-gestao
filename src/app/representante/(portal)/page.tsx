import { redirect } from "next/navigation";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { getPdvCatalog } from "@/modules/reseller-portal/pdv-service";
import { PdvTerminal } from "./pdv-terminal";

/**
 * PDV de atendimento: aberto sem PIN, para quem atende no balcão. Só mostra
 * produto, foto, preço de venda e estoque — nada de custo, repasse ou ganho.
 */
export default async function RepresentantePdvPage() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  const catalog = await getPdvCatalog(session.tenantId, session.resellerId);

  return (
    <div>
      <div className="mb-5 print:hidden">
        <h1 className="text-2xl font-bold text-neutral-900 md:text-3xl">Olá, {session.name}!</h1>
        <p className="text-neutral-600">Busque pelo nome ou leia o código de barras para vender.</p>
      </div>
      {catalog.displays.length === 0 ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-600 shadow-sm">
          Nenhum expositor instalado no seu ponto ainda. Fale com a Eficaz BR.
        </div>
      ) : (
        <PdvTerminal displays={catalog.displays} products={catalog.products} />
      )}
    </div>
  );
}
