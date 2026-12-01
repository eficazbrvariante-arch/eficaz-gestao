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
  resellerId: string;
  tenantId: string;
  name: string;
  tenantName: string;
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
      reseller: {
        select: {
          id: true,
          tenantId: true,
          name: true,
          status: true,
          portalEnabled: true,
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
    resellerId: reseller.id,
    tenantId: reseller.tenantId,
    name: reseller.name,
    tenantName: reseller.tenant.tradeName || reseller.tenant.name,
  };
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
