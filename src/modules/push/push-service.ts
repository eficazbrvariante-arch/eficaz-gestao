import { sendNotification, WebPushError } from "web-push";
import { prisma } from "@/lib/prisma";
import type { PushSubscriptionInput } from "@/lib/validations/push-subscription";
import { orderPushMessage, pdvNoticePushMessage, type PushMessage } from "./push-message";

/** Celular desligado: o serviço guarda e entrega em até 24 h. */
const TTL_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 8_000;

function vapidDetails() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

/** `null` quando as chaves não estão configuradas neste ambiente. */
export function getPushPublicKey(): string | null {
  return vapidDetails()?.publicKey ?? null;
}

type Target = { id: string; endpoint: string; p256dh: string; auth: string };

async function deliver(target: Target, message: PushMessage): Promise<boolean> {
  const vapid = vapidDetails();
  if (!vapid) return false;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(message),
        { vapidDetails: vapid, TTL: TTL_SECONDS, urgency: "high", timeout: TIMEOUT_MS }
      );
      return true;
    } catch (error) {
      const status = error instanceof WebPushError ? error.statusCode : null;
      if (status === 404 || status === 410) {
        // O aparelho desinstalou ou bloqueou: esse endereço nunca mais funciona.
        await prisma.pushSubscription.deleteMany({ where: { id: target.id } });
        return false;
      }
      const canRetry = status === null || status === 429 || status >= 500;
      if (!canRetry || attempt === 2) {
        // Sem o endereço no log: quem o tem, com as chaves, notifica o aparelho.
        console.error("[push] notificação não entregue", { subscriptionId: target.id, status });
        return false;
      }
    }
  }
  return false;
}

/**
 * Envia para os aparelhos ativados pelos Administradores. O papel, o usuário e
 * o dispositivo são conferidos agora, e não só na ativação: quem foi desligado,
 * rebaixado ou teve o aparelho revogado para de receber na hora.
 */
async function notifyAdmins(tenantId: string, message: PushMessage) {
  const targets = await prisma.pushSubscription.findMany({
    where: { tenantId, user: { active: true, role: "ADMIN" }, device: { status: "APPROVED" } },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  await Promise.all(targets.map((target) => deliver(target, message)));
}

/**
 * Chamar dentro de `after()`: roda depois da resposta e nunca lança erro, para
 * uma falha aqui não encostar no pedido nem no aviso, que já estão salvos.
 */
export async function notifyNewOrder(tenantId: string, orderId: string) {
  if (!vapidDetails()) return;
  try {
    const order = await prisma.order.findFirst({
      where: { id: orderId, tenantId },
      select: { id: true, number: true, total: true, origin: true },
    });
    if (order) await notifyAdmins(tenantId, orderPushMessage({ ...order, total: Number(order.total) }));
  } catch (error) {
    console.error("[push] falha ao notificar pedido", error);
  }
}

export async function notifyNewPdvNotice(
  tenantId: string,
  notice: { id: string; authorName: string; message: string },
  origin: "STORE" | "DISPLAY" | "MOBILE" = "STORE"
) {
  if (!vapidDetails()) return;
  try {
    await notifyAdmins(tenantId, pdvNoticePushMessage(notice, origin));
  } catch (error) {
    console.error("[push] falha ao notificar aviso do PDV", error);
  }
}

type Owner = { tenantId: string; userId: string };

export async function savePushSubscription(owner: Owner & { deviceId: string }, input: PushSubscriptionInput) {
  const data = { ...owner, p256dh: input.keys.p256dh, auth: input.keys.auth };
  await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: { ...data, endpoint: input.endpoint },
    update: data,
  });
}

export async function hasPushSubscription({ tenantId, userId }: Owner, endpoint: string): Promise<boolean> {
  return (await prisma.pushSubscription.count({ where: { tenantId, userId, endpoint } })) > 0;
}

export async function removePushSubscription({ tenantId, userId }: Owner, endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { tenantId, userId, endpoint } });
}

/** Ao sair da conta: aparelho deslogado não continua recebendo dados da loja. */
export async function removeDevicePushSubscriptions(deviceId: string) {
  await prisma.pushSubscription.deleteMany({ where: { deviceId } });
}

export async function sendTestPush({ tenantId, userId }: Owner, endpoint: string): Promise<boolean> {
  const target = await prisma.pushSubscription.findFirst({
    where: { tenantId, userId, endpoint },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (!target) return false;
  return deliver(target, {
    title: "Teste de notificação",
    body: "Funcionou! Pedidos novos e avisos do PDV vão chegar assim.",
    url: "/dashboard",
    tag: `teste-${Date.now()}`,
  });
}
