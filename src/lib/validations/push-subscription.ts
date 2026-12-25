import { z } from "zod";

/**
 * Serviços de notificação dos navegadores. O servidor faz uma chamada para o
 * endereço que o navegador informa, então só vale o de um desses serviços.
 */
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "jmt17.google.com",
  "updates.push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
];

export function isPushServiceUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "") return false;
  return PUSH_HOSTS.some((host) => (host.startsWith(".") ? url.hostname.endsWith(host) : url.hostname === host));
}

export const pushEndpointSchema = z
  .string()
  .max(2000)
  .refine(isPushServiceUrl, "Este navegador usa um serviço de notificação que o sistema não reconhece.");

export const pushSubscriptionSchema = z.object({
  endpoint: pushEndpointSchema,
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;
