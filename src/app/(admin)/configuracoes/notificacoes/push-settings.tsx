"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, CircleCheck, Send, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { activatePushAction, deactivatePushAction, isPushActiveAction, sendTestPushAction } from "./actions";

const SW_URL = "/api/painel/sw.js";

type Status = "checking" | "install-ios" | "unsupported" | "blocked" | "off" | "on";

function isIos() {
  // O iPad se apresenta como Mac; a tela de toque é o que o denuncia.
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function hasPushSupport() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function decodeKey(base64Url: string) {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64Url.length / 4) * 4, "=");
  return Uint8Array.from(window.atob(base64), (char) => char.charCodeAt(0));
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function detectStatus(): Promise<Status> {
  if (isIos() && !isInstalled()) return "install-ios";
  if (!hasPushSupport()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const subscription = await currentSubscription();
  return subscription && (await isPushActiveAction(subscription.endpoint)) ? "on" : "off";
}

async function subscribe(publicKey: string) {
  await navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" });
  const registration = await navigator.serviceWorker.ready;
  // Uma inscrição antiga pode ter sido feita com outra chave, e aí o navegador recusa a nova.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeKey(publicKey) });
}

export function PushSettings({ publicKey }: { publicKey: string | null }) {
  const [status, setStatus] = useState<Status>("checking");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    detectStatus()
      .catch((): Status => "off")
      .then((next) => {
        if (active) setStatus(next);
      });
    return () => {
      active = false;
    };
  }, []);

  const run = async (task: () => Promise<{ ok: boolean; text: string } | null>, failure: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      setFeedback(await task());
    } catch {
      setFeedback({ ok: false, text: failure });
    } finally {
      setBusy(false);
    }
  };

  const activate = () =>
    run(async () => {
      // Precisa ser a primeira coisa depois do toque, senão o iPhone ignora o pedido.
      const permission = await Notification.requestPermission();
      if (permission === "denied") {
        setStatus("blocked");
        return null;
      }
      if (permission !== "granted" || !publicKey) {
        return { ok: false, text: "Para receber, toque em Ativar e escolha Permitir." };
      }
      const { endpoint, keys } = (await subscribe(publicKey)).toJSON();
      const result = await activatePushAction({
        endpoint: endpoint ?? "",
        keys: { p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" },
      });
      if (!result.ok) return { ok: false, text: result.error };
      setStatus("on");
      return { ok: true, text: "Pronto! Agora envie um teste para conferir." };
    }, "Não foi possível ativar. Confira a internet e tente de novo.");

  const deactivate = () =>
    run(async () => {
      const subscription = await currentSubscription();
      if (subscription) {
        const result = await deactivatePushAction(subscription.endpoint);
        if (!result.ok) return { ok: false, text: result.error };
        await subscription.unsubscribe();
      }
      setStatus("off");
      return { ok: true, text: "Este aparelho não recebe mais notificações." };
    }, "Não foi possível desativar. Tente de novo.");

  const sendTest = () =>
    run(async () => {
      const subscription = await currentSubscription();
      if (!subscription) {
        setStatus("off");
        return { ok: false, text: "Este aparelho não está mais ativado. Ative de novo." };
      }
      const result = await sendTestPushAction(subscription.endpoint);
      return result.ok
        ? { ok: true, text: "Teste enviado. Deve chegar em alguns segundos." }
        : { ok: false, text: result.error };
    }, "Não foi possível enviar o teste. Confira a internet e tente de novo.");

  if (!publicKey) {
    return (
      <Card>
        <p className="text-sm text-text-secondary">As notificações ainda não foram configuradas neste ambiente.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardTitle className="flex items-center gap-2 text-base">
          <Smartphone aria-hidden="true" className="h-5 w-5 text-brand" />
          Este aparelho
        </CardTitle>

        {status === "checking" && <p className="text-sm text-text-secondary">Conferindo...</p>}

        {status === "install-ios" && (
          <div className="text-sm text-foreground">
            <p>No iPhone, primeiro coloque o sistema na Tela de Início:</p>
            <ol className="mt-3 list-decimal space-y-2 pl-5">
              <li>
                No Safari, toque no botão <strong>Compartilhar</strong> (quadrado com seta para cima).
              </li>
              <li>
                Escolha <strong>Adicionar à Tela de Início</strong> e confirme.
              </li>
              <li>
                Abra pelo ícone novo, <strong>Eficaz</strong>, e entre na sua conta.
              </li>
              <li>
                Volte em <strong>Configurações → Notificações no celular</strong> e toque em Ativar.
              </li>
            </ol>
            <p className="mt-3 text-text-secondary">Precisa do iOS 16.4 ou mais novo.</p>
          </div>
        )}

        {status === "unsupported" && (
          <p className="text-sm text-foreground">
            Este navegador não recebe notificações. No Android, use o Chrome. No iPhone, atualize para o iOS 16.4 ou
            mais novo.
          </p>
        )}

        {status === "blocked" && (
          <p className="text-sm text-foreground">
            As notificações estão bloqueadas neste aparelho. Abra os ajustes do celular ou do navegador, libere as
            notificações deste site e volte aqui.
          </p>
        )}

        {status === "off" && (
          <>
            <p className="mb-4 flex items-center gap-2 text-sm text-text-secondary">
              <BellOff aria-hidden="true" className="h-5 w-5 shrink-0" />
              Notificações desativadas.
            </p>
            <Button variant="brand" fullWidth={false} className="min-h-11 gap-2 px-6" disabled={busy} onClick={activate}>
              <Bell aria-hidden="true" className="h-4 w-4" />
              {busy ? "Ativando..." : "Ativar notificações"}
            </Button>
          </>
        )}

        {status === "on" && (
          <>
            <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-success">
              <CircleCheck aria-hidden="true" className="h-5 w-5 shrink-0" />
              Notificações ativadas.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button variant="brand" fullWidth={false} className="min-h-11 gap-2 px-6" disabled={busy} onClick={sendTest}>
                <Send aria-hidden="true" className="h-4 w-4" />
                Enviar teste
              </Button>
              <Button variant="secondary" fullWidth={false} className="min-h-11 px-6" disabled={busy} onClick={deactivate}>
                Desativar
              </Button>
            </div>
          </>
        )}

        <p role="status" className={`text-sm ${feedback ? "mt-4" : ""} ${feedback?.ok ? "text-success" : "text-danger"}`}>
          {feedback?.text}
        </p>
      </Card>

      <Card>
        <CardTitle className="text-base">Bom saber</CardTitle>
        <ul className="list-disc space-y-2 pl-5 text-sm text-text-secondary">
          <li>O som é o padrão do celular. No silencioso ou no Não Perturbe, aparece, mas não toca.</li>
          <li>Se você sair da conta, este aparelho para de receber até ativar de novo.</li>
          <li>Perdeu o celular? Revogue o aparelho em Dispositivos e ele para de receber na hora.</li>
        </ul>
      </Card>
    </div>
  );
}
