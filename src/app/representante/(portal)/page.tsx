import { redirect } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { getResellerSession } from "@/modules/reseller-portal/portal-session";
import { getPdvCatalog } from "@/modules/reseller-portal/pdv-service";
import { listResellerPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";
import { MobileHome } from "./mobile/mobile-home";
import { MessagesPanel } from "./messages-panel";
import { PdvTerminal } from "./pdv-terminal";

/**
 * PDV de atendimento: aberto sem PIN, para quem atende no balcão. Só mostra
 * produto, foto, preço de venda e estoque — nada de custo, repasse ou ganho.
 */
export default async function RepresentantePdvPage() {
  const session = await getResellerSession();
  if (!session) redirect("/representante/entrar");
  if (session.channel === "MOBILE") {
    return <MobileHome tenantId={session.tenantId} resellerId={session.resellerId} name={session.name} />;
  }
  const [catalog, notices] = await Promise.all([
    getPdvCatalog(session.tenantId, session.resellerId),
    listResellerPdvNotices(session.tenantId, session.resellerId),
  ]);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
        <h1 className="text-2xl font-bold text-neutral-900 md:text-3xl">Olá, {session.name}!</h1>
        <p className="text-neutral-600">Busque pelo nome ou leia o código de barras para vender.</p>
        </div>
        {/* No celular o quadro fica abaixo de todos os produtos. */}
        <a
          href="#mensagens"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-neutral-300 bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-neutral-50"
        >
          <MessageCircle aria-hidden="true" className="h-5 w-5 text-green-700" />
          Mensagens
        </a>
      </div>
      {catalog.displays.length === 0 ? (
        <div className="rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-600 shadow-sm">
          Nenhum expositor instalado no seu ponto ainda. Fale com a Eficaz BR.
        </div>
      ) : (
        <PdvTerminal displays={catalog.displays} products={catalog.products} />
      )}
      <MessagesPanel initialNotices={notices} />
    </div>
  );
}
