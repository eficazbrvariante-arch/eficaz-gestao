import { randomBytes } from "crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/lib/tokens";

/**
 * Sessão do Portal do Representante — separada da sessão NextAuth da equipe
 * (`src/lib/auth.ts`) e da sessão de cliente da loja. O cookie carrega só um
 * token opaco, restrito ao caminho `/representante`; o banco guarda o hash.
 * Um representante logado nunca tem acesso a nenhuma rota do painel da loja.
 */
const COOKIE_NAME = "eg_reseller_session";
const COOKIE_PATH = "/representante";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 dias
/** Administrativo liberado pelo PIN fecha sozinho depois deste tempo parado. */
export const ADMIN_IDLE_MS = 15 * 60 * 1000;

async function readToken() {
  return (await cookies()).get(COOKIE_NAME)?.value ?? null;
}

async function writeCookie(token: string, maxAgeSeconds: number) {
  (await cookies()).set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: maxAgeSeconds,
    path: COOKIE_PATH,
  });
}

/** Revoga a sessão do cookie atual (se houver) e cria uma nova. */
export async function startResellerSession(tenantId: string, resellerId: string) {
  const previous = await readToken();
  if (previous) {
    await prisma.resellerSession.updateMany({
      where: { tokenHash: hashToken(previous), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  const token = randomBytes(32).toString("base64url");
  await prisma.resellerSession.create({
    data: {
      tenantId,
      resellerId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  await writeCookie(token, SESSION_TTL_MS / 1000);
}

export type ResellerPortalSession = {
  sessionId: string;
  resellerId: string;
  tenantId: string;
  name: string;
  tenantName: string;
  /** MOBILE = motoboy (BR Mobile): usa telas próprias, não o PDV do expositor. */
  channel: "DISPLAY" | "MOBILE";
  /** Administrativo liberado pelo PIN agora. */
  adminUnlocked: boolean;
  /** O revendedor já tem PIN criado. */
  hasPin: boolean;
};

/**
 * Representante da sessão atual, ou `null`. Reconfere no banco a cada
 * requisição: acesso desligado pela loja, revendedor inativado, sessão
 * revogada ou vencida — qualquer um derruba o acesso na hora.
 */
export async function getResellerSession(): Promise<ResellerPortalSession | null> {
  const token = await readToken();
  if (!token) return null;

  const session = await prisma.resellerSession.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      adminUntil: true,
      reseller: {
        select: {
          id: true,
          tenantId: true,
          name: true,
          status: true,
          channel: true,
          portalEnabled: true,
          portalPinHash: true,
          tenant: { select: { name: true, tradeName: true } },
        },
      },
    },
  });
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) return null;
  const { reseller } = session;
  if (!reseller.portalEnabled || reseller.status === "INACTIVE") return null;

  await prisma.resellerSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
  return {
    sessionId: session.id,
    resellerId: reseller.id,
    tenantId: reseller.tenantId,
    name: reseller.name,
    channel: reseller.channel,
    tenantName: reseller.tenant.tradeName || reseller.tenant.name,
    adminUnlocked: !!session.adminUntil && session.adminUntil.getTime() > Date.now(),
    hasPin: !!reseller.portalPinHash,
  };
}

/**
 * Sessão com o administrativo liberado (PIN conferido no servidor há menos de
 * 15 minutos parado). Cada uso renova o prazo. Toda página e action do
 * administrativo passa por aqui — esconder na tela não basta.
 */
export async function requireResellerAdmin(): Promise<ResellerPortalSession | null> {
  const session = await getResellerSession();
  // O administrativo é do expositor: motoboy (BR Mobile) nunca entra.
  if (!session || session.channel !== "DISPLAY" || !session.adminUnlocked) return null;
  await prisma.resellerSession.update({
    where: { id: session.sessionId },
    data: { adminUntil: new Date(Date.now() + ADMIN_IDLE_MS) },
  });
  return session;
}

/** O mesmo PIN e prazo, para o Painel do motoboy (ganhos e fechamento). */
export async function requireMobilePanel(): Promise<ResellerPortalSession | null> {
  const session = await getResellerSession();
  if (!session || session.channel !== "MOBILE" || !session.adminUnlocked) return null;
  await unlockResellerAdmin(session.sessionId);
  return session;
}

export async function unlockResellerAdmin(sessionId: string) {
  await prisma.resellerSession.update({
    where: { id: sessionId },
    data: { adminUntil: new Date(Date.now() + ADMIN_IDLE_MS) },
  });
}

export async function lockResellerAdmin(sessionId: string) {
  await prisma.resellerSession.update({ where: { id: sessionId }, data: { adminUntil: null } });
}

/** Logout: revoga no servidor e limpa o cookie. */
export async function endResellerSession() {
  const token = await readToken();
  if (token) {
    await prisma.resellerSession.updateMany({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  await writeCookie("", 0);
}

/** Derruba todas as sessões de um representante (troca de senha, acesso desligado). */
export async function revokeAllResellerSessions(resellerId: string) {
  await prisma.resellerSession.updateMany({
    where: { resellerId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
