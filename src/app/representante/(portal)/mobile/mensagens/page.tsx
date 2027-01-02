import { listResellerPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";
import { MessagesPanel } from "../../messages-panel";
import { requireMobileSession } from "../session";

/** Conversa do motoboy com a loja. Só ele e o Administrador veem. */
export default async function MobileMessagesPage() {
  const { tenantId, resellerId } = await requireMobileSession();
  const notices = await listResellerPdvNotices(tenantId, resellerId, "MOBILE");
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Mensagens</h1>
        <p className="text-sm text-text-secondary">Fale com a Eficaz BR. Só você e a loja veem esta conversa.</p>
      </div>
      <MessagesPanel initialNotices={notices} dark />
    </div>
  );
}
