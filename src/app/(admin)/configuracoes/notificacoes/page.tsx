import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { canReceivePushNotifications } from "@/lib/permissions";
import { getPushPublicKey } from "@/modules/push/push-service";
import { PushSettings } from "./push-settings";

export default async function NotificacoesPage() {
  const user = await requireUser();
  if (!canReceivePushNotifications(user.role)) redirect("/dashboard");

  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold text-foreground">Notificações no celular</h1>
      <p className="mb-6 mt-1 text-sm text-text-secondary">
        O celular avisa quando entra um pedido online ou um aviso do PDV, mesmo com o sistema fechado. Ative em cada
        aparelho que deve receber.
      </p>
      <PushSettings publicKey={getPushPublicKey()} />
    </div>
  );
}
