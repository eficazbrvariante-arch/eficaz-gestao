"use server";

import { getCurrentUser, requireUser } from "@/lib/session";
import { canReceivePushNotifications } from "@/lib/permissions";
import {
  pushEndpointSchema,
  pushSubscriptionSchema,
  type PushSubscriptionInput,
} from "@/lib/validations/push-subscription";
import {
  hasPushSubscription,
  removePushSubscription,
  savePushSubscription,
  sendTestPush,
} from "@/modules/push/push-service";

type Result = { ok: true } | { ok: false; error: string };

const FORBIDDEN: Result = { ok: false, error: "Só o Administrador recebe essas notificações." };

export async function isPushActiveAction(endpoint: string): Promise<boolean> {
  const user = await requireUser();
  const parsed = pushEndpointSchema.safeParse(endpoint);
  if (!canReceivePushNotifications(user.role) || !parsed.success) return false;
  return hasPushSubscription({ tenantId: user.tenantId, userId: user.id }, parsed.data);
}

export async function activatePushAction(input: PushSubscriptionInput): Promise<Result> {
  const user = await requireUser();
  if (!canReceivePushNotifications(user.role)) return FORBIDDEN;

  const parsed = pushSubscriptionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };

  // `requireUser` já garantiu que a sessão tem um dispositivo aprovado.
  const deviceId = (await getCurrentUser())?.deviceId;
  if (!deviceId) return { ok: false, error: "Entre de novo na conta e tente outra vez." };

  await savePushSubscription({ tenantId: user.tenantId, userId: user.id, deviceId }, parsed.data);
  return { ok: true };
}

export async function deactivatePushAction(endpoint: string): Promise<Result> {
  const user = await requireUser();
  const parsed = pushEndpointSchema.safeParse(endpoint);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  await removePushSubscription({ tenantId: user.tenantId, userId: user.id }, parsed.data);
  return { ok: true };
}

export async function sendTestPushAction(endpoint: string): Promise<Result> {
  const user = await requireUser();
  if (!canReceivePushNotifications(user.role)) return FORBIDDEN;
  const parsed = pushEndpointSchema.safeParse(endpoint);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const delivered = await sendTestPush({ tenantId: user.tenantId, userId: user.id }, parsed.data);
  return delivered
    ? { ok: true }
    : { ok: false, error: "O teste não foi entregue. Desative, ative de novo e repita o teste." };
}
