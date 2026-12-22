import { prisma } from "@/lib/prisma";
import { hashToken, generateShortCode } from "@/lib/tokens";
import { addDaysISO, periodRange, todayISO } from "@/lib/format";
import { parseConvenioRules } from "@/lib/validations/convenio";

const SHORT_CODE_LENGTH = 6;

/** Aceita a URL completa lida pelo leitor (`.../c/TOKEN`), o token puro ou o código curto de 6 dígitos, digitados à mão. */
export function extractCredentialToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/\/c\/([^/?#]+)/);
  return (match ? match[1] : trimmed).trim();
}

function isShortCode(input: string): boolean {
  return new RegExp(`^\\d{${SHORT_CODE_LENGTH}}$`).test(input);
}

/**
 * Gera o código curto de um novo colaborador, único por tenant. Poucas
 * dezenas de colaboradores por loja no máximo, então a chance de colisão é
 * desprezível — o retry aqui é só uma rede de segurança, não algo esperado
 * de acontecer na prática.
 */
export async function generateUniqueConvenioShortCode(tenantId: string): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateShortCode(SHORT_CODE_LENGTH);
    const exists = await prisma.convenioMember.findUnique({
      where: { tenantId_shortCode: { tenantId, shortCode: code } },
      select: { id: true },
    });
    if (!exists) return code;
  }
  throw new Error("Não foi possível gerar um código de colaborador único. Tente novamente.");
}

const STATUS_MESSAGES: Record<string, string> = {
  PENDING: "Cadastro ainda pendente de aprovação.",
  SUSPENDED: "Colaborador suspenso do convênio.",
  BLOCKED: "Colaborador bloqueado.",
  CANCELLED: "Colaborador não pertence mais ao convênio.",
};

export type ConvenioCredential = {
  member: { id: string; name: string; selfieUrl: string };
  convenio: { id: string; name: string };
  benefitAmount: number;
};

export type ResolveConvenioCredentialResult =
  | ({ ok: true } & ConvenioCredential)
  | { ok: false; error: string };

/**
 * Quantos benefícios (não revertidos) o colaborador já usou no período atual
 * — corte por dia civil (fuso -03:00), nunca janela rolante de 24h (ver
 * decisão registrada no plano do módulo: "reseta sempre à meia-noite").
 * `periodDays: 1` = só hoje; `periodDays: 7` = hoje e os 6 dias anteriores.
 */
export async function countRedemptionsInCurrentPeriod(memberId: string, periodDays: number) {
  const periodStart = addDaysISO(todayISO(), -(periodDays - 1));
  const { start } = periodRange(periodStart, todayISO());
  return prisma.convenioRedemption.count({
    where: { memberId, reversedAt: null, createdAt: { gte: start } },
  });
}

async function validateMemberForRedemption(
  tenantId: string,
  member: {
    id: string;
    tenantId: string;
    convenioId: string;
    name: string;
    selfieUrl: string;
    status: string;
    validUntil: Date | null;
    convenio: { name: string; active: boolean; rules: unknown };
  } | null
): Promise<ResolveConvenioCredentialResult> {
  if (!member || member.tenantId !== tenantId) {
    return { ok: false, error: "QR Code de convênio não reconhecido." };
  }
  if (!member.convenio.active) {
    return { ok: false, error: "Este convênio não está mais disponível." };
  }
  if (member.status !== "ACTIVE") {
    return { ok: false, error: STATUS_MESSAGES[member.status] ?? "Benefício indisponível." };
  }
  if (member.validUntil && member.validUntil < new Date()) {
    return { ok: false, error: "Cadastro do colaborador expirado." };
  }

  const rules = parseConvenioRules(member.convenio.rules);
  const used = await countRedemptionsInCurrentPeriod(member.id, rules.periodDays);
  if (used >= rules.usesPerPeriod) {
    return { ok: false, error: "Limite de uso do benefício já foi atingido no período." };
  }

  return {
    ok: true,
    member: { id: member.id, name: member.name, selfieUrl: member.selfieUrl },
    convenio: { id: member.convenioId, name: member.convenio.name },
    benefitAmount: rules.benefitAmount,
  };
}

/**
 * Resolve e valida a credencial (QR Code) de um colaborador de convênio —
 * usada na checagem prévia no PDV, quando só se tem o token lido/digitado
 * (mostra o "confirme que é essa pessoa" pro vendedor).
 */
export async function resolveConvenioCredential(
  tenantId: string,
  rawInput: string
): Promise<ResolveConvenioCredentialResult> {
  const scannedCode = extractCredentialToken(rawInput);
  if (!scannedCode) return { ok: false, error: "Código do convênio vazio." };

  const member = isShortCode(scannedCode)
    ? await prisma.convenioMember.findUnique({
        where: { tenantId_shortCode: { tenantId, shortCode: scannedCode } },
        include: { convenio: true },
      })
    : await prisma.convenioMember.findUnique({
        where: { credentialTokenHash: hashToken(scannedCode) },
        include: { convenio: true },
      });
  return validateMemberForRedemption(tenantId, member);
}

/**
 * Revalida o colaborador pelo id, já resolvido antes no PDV — usada dentro
 * de `createSale`, no momento de fechar a venda de verdade. Nunca confia
 * que "já foi validado antes": o tempo entre escanear e pagar pode ter
 * mudado o status, e é aqui que a checagem vale de fato.
 */
export async function revalidateConvenioMember(
  tenantId: string,
  memberId: string
): Promise<ResolveConvenioCredentialResult> {
  const member = await prisma.convenioMember.findUnique({
    where: { id: memberId },
    include: { convenio: true },
  });
  return validateMemberForRedemption(tenantId, member);
}

// ---------------------------------------------------------------- Busca por nome/CPF no PDV

export type ConvenioMemberSearchResult = {
  id: string;
  name: string;
  convenioName: string;
  /** CPF mascarado (só os dígitos do meio) — o vendedor confere sem ver o número inteiro. */
  maskedDocument: string;
  selfieUrl: string;
  status: string;
};

function maskDocument(document: string) {
  const d = document.replace(/\D/g, "");
  if (d.length !== 11) return "CPF cadastrado";
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

/**
 * Quando o colaborador esqueceu o código: busca pelo nome (3+ letras) ou
 * pelo CPF (11 dígitos, com ou sem pontuação; ou um trecho de 4+ dígitos).
 * Só lista — quem aplica o benefício continua sendo `revalidateConvenioMember`
 * depois de o vendedor conferir a foto. No máximo 8 resultados.
 */
export async function searchConvenioMembers(tenantId: string, rawQuery: string): Promise<ConvenioMemberSearchResult[]> {
  const query = rawQuery.trim();
  const digits = query.replace(/[.\-\s/]/g, "");
  const onlyDigits = /^\d+$/.test(digits);

  let where;
  if (onlyDigits) {
    if (digits.length === 11) where = { document: digits };
    else if (digits.length >= 4) where = { document: { contains: digits } };
    else return [];
  } else {
    if (query.length < 3) return [];
    where = { name: { contains: query, mode: "insensitive" as const } };
  }

  const members = await prisma.convenioMember.findMany({
    where: { tenantId, ...where },
    orderBy: { name: "asc" },
    take: 8,
    select: {
      id: true,
      name: true,
      document: true,
      selfieUrl: true,
      status: true,
      convenio: { select: { name: true } },
    },
  });
  // Ativos primeiro: são os que podem usar o benefício agora.
  members.sort((a, b) => Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE"));
  return members.map((m) => ({
    id: m.id,
    name: m.name,
    convenioName: m.convenio.name,
    maskedDocument: maskDocument(m.document),
    selfieUrl: m.selfieUrl,
    status: m.status,
  }));
}
