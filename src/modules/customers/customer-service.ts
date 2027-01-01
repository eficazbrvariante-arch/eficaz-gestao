import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { normalizeUsername } from "@/lib/validations/customer-auth";
import { generateResetToken, hashToken } from "@/lib/tokens";
import { revokeAllCustomerSessions } from "@/modules/customers/customer-session";

/** Mesmo TTL do reset de senha do funcionário (`(auth)/actions.ts`). */
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

/**
 * Custo do bcrypt para senha de cliente — deliberadamente maior que o custo 10
 * já usado para `User`/funcionário (`usuarios/actions.ts`, `(auth)/actions.ts`):
 * login de cliente é bem menos frequente que o de funcionário, o custo extra
 * é aceitável.
 */
const PASSWORD_COST = 12;

const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_USERNAME = 5;
const MAX_ATTEMPTS_PER_IP = 20;

/**
 * Próximo "Número Eficaz" (`EF-000001`) do tenant — incrementa
 * `Tenant.customerSequence` atomicamente dentro da MESMA transação que cria
 * o cliente (mesmo padrão de `Sale.number`/`Tenant.saleSequence` em
 * `sale-service.ts`), pra nunca duas criações simultâneas saírem com o
 * mesmo número.
 */
export async function nextEficazNumber(tx: Prisma.TransactionClient, tenantId: string): Promise<string> {
  const tenant = await tx.tenant.update({
    where: { id: tenantId },
    data: { customerSequence: { increment: 1 } },
    select: { customerSequence: true },
  });
  return `EF-${String(tenant.customerSequence).padStart(6, "0")}`;
}

/** Saldo de crédito de loja do cliente — usado na própria "Minha conta" da loja online. */
export async function getCustomerCreditBalance(tenantId: string, customerId: string): Promise<number> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { creditBalance: true },
  });
  return customer ? Number(customer.creditBalance) : 0;
}

export type CustomerProfile = {
  name: string;
  document: string | null;
  phone: string | null;
  email: string | null;
  username: string | null;
};

/** Dados cadastrais do próprio cliente, só para exibição em "Meus Dados" —
 *  não existe edição de cadastro pelo cliente hoje, só troca de senha. */
export async function getCustomerProfile(tenantId: string, customerId: string): Promise<CustomerProfile | null> {
  return prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { name: true, document: true, phone: true, email: true, username: true },
  });
}

export async function isUsernameAvailable(tenantId: string, usernameRaw: string): Promise<boolean> {
  const username = normalizeUsername(usernameRaw);
  const existing = await prisma.customer.findUnique({
    where: { tenantId_username: { tenantId, username } },
    select: { id: true },
  });
  return existing === null;
}

type RegisterCustomerData = {
  username: string;
  password: string;
  name: string;
  phone: string;
  email?: string | null;
  document?: string | null;
  /** `YYYY-MM-DD`, mesmo formato do `<input type="date">` do formulário. */
  birthDate?: string | null;
  addressStreet?: string | null;
  addressNumber?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  /** Preenchido só quando a conta nasce junto com um cadastro de convênio (ver `submitConvenioSignupAction`). */
  convenioMemberId?: string | null;
};

/** `YYYY-MM-DD` (fuso de Brasília) para `Date`, ao meio-dia para não escorregar de dia — mesma regra do cadastro feito pelo painel (`(admin)/clientes/actions.ts`). */
function parseDateOnly(value: string | null | undefined) {
  if (!value) return null;
  return new Date(`${value}T12:00:00-03:00`);
}

/**
 * Cria a conta dentro da MESMA transação que cria o pedido (`createOrder`) —
 * por isso recebe o client de transação explicitamente e nunca importa o
 * `prisma` global aqui dentro, pra não escapar do isolamento da transação.
 * Colisão de `username` (corrida rara — já checado por `isUsernameAvailable`
 * antes, mas não atomicamente) estoura `P2002`, deixado propagar para o
 * chamador tratar.
 */
export async function registerCustomer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  data: RegisterCustomerData
) {
  const username = normalizeUsername(data.username);
  const passwordHash = await bcrypt.hash(data.password, PASSWORD_COST);
  const eficazNumber = await nextEficazNumber(tx, tenantId);

  return tx.customer.create({
    data: {
      tenantId,
      eficazNumber,
      username,
      passwordHash,
      name: data.name,
      phone: data.phone,
      email: data.email || null,
      document: data.document || null,
      birthDate: parseDateOnly(data.birthDate),
      addressStreet: data.addressStreet || null,
      addressNumber: data.addressNumber || null,
      addressCity: data.addressCity || null,
      addressState: data.addressState || null,
      addressZip: data.addressZip || null,
      convenioMemberId: data.convenioMemberId || null,
    },
    select: { id: true, name: true, username: true },
  });
}

export type AuthenticatedCustomer = { customerId: string; name: string; username: string };

/**
 * Login por `@usuário` + senha, com limite de tentativas por usuário e por
 * IP (`CustomerLoginAttempt`). Retorna `null` para QUALQUER falha — usuário
 * inexistente, senha errada ou limite excedido — sempre pelo mesmo caminho,
 * pra nunca revelar ao chamador (e por tabela, ao cliente) se o `@usuário`
 * existe ou não.
 */
export async function authenticateCustomer(
  tenantId: string,
  usernameRaw: string,
  password: string,
  ipAddress: string | null
): Promise<AuthenticatedCustomer | null> {
  const username = normalizeUsername(usernameRaw);
  const cutoff = new Date(Date.now() - LOGIN_ATTEMPT_WINDOW_MS);

  async function fail() {
    await prisma.customerLoginAttempt.create({ data: { tenantId, username, ipAddress } });
    return null;
  }

  const [attemptsByUsername, attemptsByIp] = await Promise.all([
    prisma.customerLoginAttempt.count({ where: { tenantId, username, createdAt: { gte: cutoff } } }),
    ipAddress
      ? prisma.customerLoginAttempt.count({ where: { tenantId, ipAddress, createdAt: { gte: cutoff } } })
      : Promise.resolve(0),
  ]);
  if (attemptsByUsername >= MAX_ATTEMPTS_PER_USERNAME || attemptsByIp >= MAX_ATTEMPTS_PER_IP) {
    return fail();
  }

  const customer = await prisma.customer.findUnique({
    where: { tenantId_username: { tenantId, username } },
    select: { id: true, name: true, username: true, passwordHash: true },
  });
  if (!customer || !customer.passwordHash) return fail();

  const matches = await bcrypt.compare(password, customer.passwordHash);
  if (!matches) return fail();

  await prisma.customer.update({ where: { id: customer.id }, data: { lastLoginAt: new Date() } });
  return { customerId: customer.id, name: customer.name, username: customer.username! };
}

/**
 * Gera o token de recuperação (mesmo padrão de `User.resetToken`: hash SHA-256
 * no banco, valor em claro só no e-mail) e devolve os dados pro chamador
 * montar o link e enviar — este módulo não manda e-mail, só resolve dados.
 * `null` quando não existe conta com login para esse e-mail nesta loja
 * (cadastro manual do lojista, sem `passwordHash`, não conta) — o chamador
 * ainda assim devolve a mesma mensagem genérica de sempre, pra não revelar
 * se o e-mail existe.
 */
export async function requestCustomerPasswordReset(
  tenantId: string,
  emailRaw: string
): Promise<{ rawToken: string; name: string; email: string } | null> {
  const email = emailRaw.trim().toLowerCase();
  const customer = await prisma.customer.findFirst({
    where: { tenantId, email, passwordHash: { not: null } },
    select: { id: true, name: true, email: true },
  });
  if (!customer || !customer.email) return null;

  const { rawToken, hashedToken } = generateResetToken();
  await prisma.customer.update({
    where: { id: customer.id },
    data: { resetToken: hashedToken, resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
  });

  return { rawToken, name: customer.name, email: customer.email };
}

/** Senha temporária legível para o lojista repassar por telefone/WhatsApp. */
export function generateRandomPassword(): string {
  return randomBytes(9).toString("base64url");
}

export type AdminSetCustomerPasswordResult = { ok: true } | { ok: false; error: string };

/**
 * Redefinição de senha pelo lojista (ficha do cliente no admin) — para
 * quando o cliente perdeu acesso e liga pedindo ajuda. Diferente de
 * `changeCustomerPassword` (cliente logado trocando a própria senha) e de
 * `resetCustomerPassword` (token por e-mail): aqui a autorização é a sessão
 * do funcionário no admin, checada pelo chamador (`requireUser`) — este
 * módulo só confere que o cliente pertence ao tenant e tem login habilitado.
 */
export async function adminSetCustomerPassword(
  tenantId: string,
  customerId: string,
  newPassword: string
): Promise<AdminSetCustomerPasswordResult> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { username: true },
  });
  if (!customer) return { ok: false, error: "Cliente não encontrado." };
  if (!customer.username) {
    return { ok: false, error: "Este cliente não tem login na loja online." };
  }

  const passwordHash = await bcrypt.hash(newPassword, PASSWORD_COST);
  await prisma.customer.update({ where: { id: customerId }, data: { passwordHash } });
  await revokeAllCustomerSessions(customerId);

  return { ok: true };
}

export type ChangeCustomerPasswordResult = { ok: true } | { ok: false; error: string };

/**
 * Troca de senha pelo próprio cliente logado (dentro de "Minha conta"),
 * diferente de `resetCustomerPassword` (via token de e-mail, sem sessão).
 * Exige a senha atual mesmo já autenticado — o cookie prova que é o mesmo
 * navegador, não que é a mesma pessoa (ex.: sessão esquecida aberta em
 * computador compartilhado). Revoga toda sessão existente (inclusive a
 * atual): quem chamou é responsável por abrir uma sessão nova depois.
 */
export async function changeCustomerPassword(
  tenantId: string,
  customerId: string,
  currentPassword: string,
  newPassword: string
): Promise<ChangeCustomerPasswordResult> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { passwordHash: true },
  });
  if (!customer || !customer.passwordHash) {
    return { ok: false, error: "Não foi possível identificar sua conta." };
  }

  const matches = await bcrypt.compare(currentPassword, customer.passwordHash);
  if (!matches) return { ok: false, error: "Senha atual incorreta." };

  const passwordHash = await bcrypt.hash(newPassword, PASSWORD_COST);
  await prisma.customer.update({ where: { id: customerId }, data: { passwordHash } });
  await revokeAllCustomerSessions(customerId);

  return { ok: true };
}

export type ResetCustomerPasswordResult = { ok: true } | { ok: false; error: string };

/**
 * Troca a senha a partir do token recebido por e-mail. Revoga toda sessão
 * ativa da conta na sequência — se alguém tinha acesso indevido (sessão
 * roubada), a troca de senha derruba esse acesso também, não só a senha antiga.
 */
export async function resetCustomerPassword(
  tenantId: string,
  token: string,
  newPassword: string
): Promise<ResetCustomerPasswordResult> {
  const hashedToken = hashToken(token);
  const customer = await prisma.customer.findFirst({
    where: { tenantId, resetToken: hashedToken },
    select: { id: true, resetTokenExpiresAt: true },
  });

  if (!customer || !customer.resetTokenExpiresAt || customer.resetTokenExpiresAt < new Date()) {
    return { ok: false, error: "Link de redefinição inválido ou expirado. Solicite um novo." };
  }

  const passwordHash = await bcrypt.hash(newPassword, PASSWORD_COST);
  await prisma.customer.update({
    where: { id: customer.id },
    data: { passwordHash, resetToken: null, resetTokenExpiresAt: null },
  });

  await revokeAllCustomerSessions(customer.id);

  return { ok: true };
}

export type GrantStoreCreditResult = { ok: true } | { ok: false; error: string };

/**
 * Concede crédito de loja manualmente (ex.: crédito positivo de um fiado
 * quitado a maior, cortesia). Reaproveita o mesmo saldo/extrato/forma de
 * pagamento (`STORE_CREDIT`) já usado pelo crédito gerado por cancelamento —
 * só ADMIN pode chamar isso (ver `canManageFiado`), verificado por quem chama.
 * Tipo `ADJUSTED_ADD` (não `GRANTED`): é um ajuste administrativo manual,
 * cujo extrato fica visível só pro Admin (ver `/clientes/[id]`) — diferente
 * do crédito automático de um cancelamento de venda, que qualquer papel com
 * acesso à ficha do cliente pode ver.
 */
export async function grantManualStoreCredit(
  tenantId: string,
  customerId: string,
  amount: number,
  reason: string,
  grantedByUserId: string
): Promise<GrantStoreCreditResult> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { id: true },
  });
  if (!customer) return { ok: false, error: "Cliente não encontrado." };

  await prisma.$transaction([
    prisma.customer.update({
      where: { id: customerId },
      data: { creditBalance: { increment: amount } },
    }),
    prisma.customerCreditMovement.create({
      data: {
        tenantId,
        customerId,
        type: "ADJUSTED_ADD",
        amount,
        userId: grantedByUserId,
        reason,
      },
    }),
  ]);

  return { ok: true };
}

/**
 * Zera o crédito de loja do cliente manualmente — ajuste administrativo, só
 * ADMIN (ver `canManageFiado`, verificado por quem chama). Mesmo padrão de
 * `grantManualStoreCredit`: fica registrado no extrato (`ADJUSTED_REMOVE`),
 * visível só pro Admin.
 */
export async function zeroCustomerStoreCredit(
  tenantId: string,
  customerId: string,
  reason: string,
  userId: string
): Promise<GrantStoreCreditResult> {
  const customer = await prisma.customer.findFirst({
    where: { id: customerId, tenantId },
    select: { id: true, creditBalance: true },
  });
  if (!customer) return { ok: false, error: "Cliente não encontrado." };

  const currentBalance = Number(customer.creditBalance);
  if (currentBalance <= 0) {
    return { ok: false, error: "Este cliente não tem crédito de loja para zerar." };
  }

  await prisma.$transaction([
    prisma.customer.update({
      where: { id: customerId },
      data: { creditBalance: 0 },
    }),
    prisma.customerCreditMovement.create({
      data: {
        tenantId,
        customerId,
        type: "ADJUSTED_REMOVE",
        amount: currentBalance,
        userId,
        reason,
      },
    }),
  ]);

  return { ok: true };
}

const toCents = (value: number) => Math.round(value * 100);

/**
 * Quanto do crédito gerado por uma venda cancelada ainda vale: o `GRANTED`
 * original mais/menos as correções já feitas por `editSaleCancelCredit`
 * (ajustes administrativos com o mesmo `saleId`). Em centavos.
 */
export async function currentSaleCreditCents(
  db: Prisma.TransactionClient | typeof prisma,
  tenantId: string,
  customerId: string,
  saleId: string
) {
  const movements = await db.customerCreditMovement.findMany({
    where: {
      tenantId,
      customerId,
      saleId,
      type: { in: ["GRANTED", "ADJUSTED_ADD", "ADJUSTED_REMOVE"] },
    },
    select: { type: true, amount: true },
  });
  return movements.reduce((sum, m) => {
    const cents = toCents(Number(m.amount));
    return m.type === "ADJUSTED_REMOVE" ? sum - cents : sum + cents;
  }, 0);
}

export type EditSaleCreditResult =
  | { ok: true; customerId: string; saleNumber: number; before: number; after: number }
  | { ok: false; error: string };

/**
 * Corrige o valor do crédito de loja gerado pelo cancelamento de uma venda
 * (ex.: cancelaram a venda inteira quando era só um item) — só ADMIN (ver
 * `canManageFiado`), verificado por quem chama. O lançamento original
 * (`GRANTED`) nunca é alterado: a diferença vira um ajuste administrativo
 * ligado à mesma venda, e o saldo do cliente muda pela diferença.
 *
 * Aceita de R$ 0,00 até o valor gerado originalmente. Se o cliente já gastou
 * parte do crédito, não deixa reduzir além do saldo que ele ainda tem.
 */
export async function editSaleCancelCredit(
  tenantId: string,
  movementId: string,
  newAmount: number,
  reason: string,
  userId: string
): Promise<EditSaleCreditResult> {
  const granted = await prisma.customerCreditMovement.findFirst({
    where: { id: movementId, tenantId, type: "GRANTED", saleId: { not: null } },
    select: {
      customerId: true,
      saleId: true,
      amount: true,
      sale: { select: { number: true } },
    },
  });
  if (!granted || !granted.saleId || !granted.sale) {
    return { ok: false, error: "Crédito de venda não encontrado." };
  }
  const saleId = granted.saleId;
  const saleNumber = granted.sale.number;

  const originalCents = toCents(Number(granted.amount));
  const newCents = toCents(newAmount);
  if (newCents < 0 || newCents > originalCents) {
    return {
      ok: false,
      error: `O novo valor deve ficar entre R$ 0,00 e o valor gerado (${(originalCents / 100)
        .toFixed(2)
        .replace(".", ",")}).`,
    };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const currentCents = await currentSaleCreditCents(tx, tenantId, granted.customerId, saleId);
      const deltaCents = newCents - currentCents;
      if (deltaCents === 0) {
        return { ok: false as const, error: "O crédito desta venda já está nesse valor." };
      }

      const delta = deltaCents / 100;
      if (deltaCents < 0) {
        // Só tira se o cliente ainda tiver esse saldo (pode já ter usado parte).
        const updated = await tx.customer.updateMany({
          where: { id: granted.customerId, tenantId, creditBalance: { gte: -delta } },
          data: { creditBalance: { decrement: -delta } },
        });
        if (updated.count === 0) {
          const customer = await tx.customer.findUnique({
            where: { id: granted.customerId },
            select: { creditBalance: true },
          });
          const balance = Number(customer?.creditBalance ?? 0).toFixed(2).replace(".", ",");
          return {
            ok: false as const,
            error: `O cliente só tem R$ ${balance} de crédito — já usou parte dele. Reduza no máximo esse valor.`,
          };
        }
      } else {
        await tx.customer.update({
          where: { id: granted.customerId },
          data: { creditBalance: { increment: delta } },
        });
      }

      const fmt = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
      await tx.customerCreditMovement.create({
        data: {
          tenantId,
          customerId: granted.customerId,
          type: deltaCents < 0 ? "ADJUSTED_REMOVE" : "ADJUSTED_ADD",
          amount: Math.abs(delta),
          saleId,
          userId,
          reason: `Correção do crédito da venda #${saleNumber}: ${fmt(currentCents)} → ${fmt(newCents)}. ${reason}`,
        },
      });

      return {
        ok: true as const,
        customerId: granted.customerId,
        saleNumber,
        before: currentCents / 100,
        after: newCents / 100,
      };
    });
    return result;
  } catch {
    return { ok: false, error: "Não foi possível corrigir o crédito. Tente novamente." };
  }
}

export type DeleteStoreCreditResult =
  | { ok: true; customerId: string; removed: number; description: string }
  | { ok: false; error: string };

/**
 * Apaga do extrato um crédito lançado errado (gerado por venda ou concedido à
 * mão) e tira do saldo o que ele ainda valia. Só ADMIN, checado por quem chama,
 * que também grava na auditoria: é o único lugar onde o registro continua.
 * Só apaga se o cliente ainda tiver esse saldo.
 */
export async function deleteStoreCredit(tenantId: string, movementId: string): Promise<DeleteStoreCreditResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const found = await tx.customerCreditMovement.findFirst({
        where: { id: movementId, tenantId },
        select: { customerId: true },
      });
      if (!found) return { ok: false as const, error: "Crédito não encontrado. Atualize a página." };
      // Segura o cliente e só então lê o crédito: dois cliques não descontam duas vezes.
      await tx.$queryRaw`SELECT id FROM "customers" WHERE id = ${found.customerId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const movement = await tx.customerCreditMovement.findFirst({
        where: { id: movementId, tenantId },
        include: { sale: { select: { number: true } }, customer: { select: { creditBalance: true } } },
      });
      // Correção de crédito de venda (ajuste com venda) some junto com o crédito dela, nunca sozinha.
      const deletable = movement && (movement.type === "GRANTED" || (movement.type === "ADJUSTED_ADD" && !movement.saleId));
      if (!movement || !deletable) {
        return { ok: false as const, error: "Este lançamento não pode ser apagado. Só um crédito que entrou para o cliente." };
      }

      let removedCents = toCents(Number(movement.amount));
      const ids = [movement.id];
      if (movement.type === "GRANTED" && movement.saleId) {
        const linked = await tx.customerCreditMovement.findMany({
          where: {
            tenantId,
            customerId: movement.customerId,
            saleId: movement.saleId,
            id: { not: movement.id },
            type: { in: ["GRANTED", "ADJUSTED_ADD", "ADJUSTED_REMOVE"] },
          },
          select: { id: true, type: true },
        });
        const corrections = linked.filter((m) => m.type !== "GRANTED");
        if (corrections.length > 0) {
          if (corrections.length !== linked.length) {
            return { ok: false as const, error: "Esta venda gerou mais de um crédito e já teve correção. Use “Cancelar crédito”." };
          }
          removedCents = await currentSaleCreditCents(tx, tenantId, movement.customerId, movement.saleId);
          ids.push(...corrections.map((m) => m.id));
        }
      }

      if (toCents(Number(movement.customer.creditBalance)) < removedCents) {
        const balance = Number(movement.customer.creditBalance).toFixed(2).replace(".", ",");
        return {
          ok: false as const,
          error: `O cliente só tem R$ ${balance}, porque já usou este crédito ou ele já foi retirado. Assim não dá para apagar.`,
        };
      }
      const removed = removedCents / 100;
      await tx.customer.update({
        where: { id: movement.customerId },
        data: { creditBalance: { decrement: removed } },
      });
      await tx.customerCreditMovement.deleteMany({ where: { tenantId, id: { in: ids } } });
      return {
        ok: true as const,
        customerId: movement.customerId,
        removed,
        description: `crédito de R$ ${Number(movement.amount).toFixed(2)} de ${movement.createdAt.toISOString()}${
          movement.sale ? `, venda #${movement.sale.number}` : ""
        }${movement.reason ? ` ("${movement.reason}")` : ""}`,
      };
    }, { maxWait: 10_000 });
  } catch (error) {
    console.error("Falha ao apagar o crédito", error);
    return { ok: false, error: "Não foi possível apagar o crédito. Nada foi alterado. Tente de novo." };
  }
}

export type MergeCustomersResult =
  | {
      ok: true;
      keptName: string;
      mergedName: string;
      creditTransferred: number;
      loginTransferred: boolean;
    }
  | { ok: false; error: string };

/**
 * Mesclagem de dois cadastros duplicados do mesmo cliente (ex.: um criado
 * manualmente no PDV, outro pelo próprio cliente no catálogo online — não
 * existe hoje vínculo automático entre os dois por telefone/e-mail/documento,
 * de propósito, para não abrir brecha de account takeover num cadastro
 * antigo; ver `registerCustomer`/`createOrder`). `keepId` é quem permanece —
 * absorve tudo de `mergeId`, que é apagado ao final. Irreversível.
 */
export async function mergeCustomers(
  tenantId: string,
  keepId: string,
  mergeId: string
): Promise<MergeCustomersResult> {
  if (keepId === mergeId) {
    return { ok: false, error: "Selecione dois cadastros diferentes para mesclar." };
  }

  const [keep, merge] = await Promise.all([
    prisma.customer.findFirst({ where: { id: keepId, tenantId } }),
    prisma.customer.findFirst({ where: { id: mergeId, tenantId } }),
  ]);
  if (!keep || !merge) return { ok: false, error: "Cliente não encontrado." };

  if (keep.username && merge.username) {
    return {
      ok: false,
      error:
        "Os dois cadastros têm login próprio na loja online — não dá pra mesclar automaticamente. Remova o login de um deles antes.",
    };
  }

  // Cliente com limite de Crédito Eficaz já concedido (aprovado e/ou usado)
  // não pode ser mesclado automaticamente: reatribuir só o histórico
  // (`CreditoEficazApplication`/`Usage`/`LimitChange`) seria fácil, mas
  // decidir o que fazer com limite/saldo/bloqueio de dois cadastros de
  // crédito ativo é decisão de negócio, não algo pra inferir sozinho aqui.
  if (Number(keep.creditoEficazLimitAmount) > 0 || Number(merge.creditoEficazLimitAmount) > 0) {
    return {
      ok: false,
      error:
        "Um dos cadastros já tem Crédito Eficaz aprovado — resolva o limite/saldo manualmente antes de mesclar.",
    };
  }

  const creditTransferred = Number(merge.creditBalance);
  const loginTransferred = !keep.username && merge.username !== null;

  try {
    await prisma.$transaction(async (tx) => {
      // Avaliação do produto é única por (loja, produto, cliente) — se os
      // dois cadastros avaliaram o mesmo produto, a do absorvido não pode
      // ser reatribuída (violaria a constraint), então é descartada.
      const [keepReviews, mergeReviews] = await Promise.all([
        tx.productReview.findMany({ where: { customerId: keepId }, select: { productId: true } }),
        tx.productReview.findMany({ where: { customerId: mergeId }, select: { id: true, productId: true } }),
      ]);
      const keptProductIds = new Set(keepReviews.map((r) => r.productId));
      const conflictingReviewIds = mergeReviews
        .filter((r) => keptProductIds.has(r.productId))
        .map((r) => r.id);
      if (conflictingReviewIds.length > 0) {
        await tx.productReview.deleteMany({ where: { id: { in: conflictingReviewIds } } });
      }

      await tx.productReview.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.sale.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.order.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.fiadoEntry.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.customerCreditMovement.updateMany({
        where: { customerId: mergeId },
        data: { customerId: keepId },
      });
      await tx.repairOrder.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.whatsAppContact.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.customerSession.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      // Histórico de Crédito Eficaz do absorvido (só chega aqui sem limite
      // ativo, já bloqueado acima) — reatribui em vez de deixar cascatear
      // no delete de `mergeId`, mesmo espírito do fiado/crédito de loja.
      await tx.creditoEficazApplication.updateMany({
        where: { customerId: mergeId },
        data: { customerId: keepId },
      });
      await tx.creditoEficazUsage.updateMany({ where: { customerId: mergeId }, data: { customerId: keepId } });
      await tx.creditoEficazLimitChange.updateMany({
        where: { customerId: mergeId },
        data: { customerId: keepId },
      });

      const keepLastPurchase = keep.lastPurchaseAt;
      const mergeLastPurchase = merge.lastPurchaseAt;
      const lastPurchaseAt =
        !keepLastPurchase || (mergeLastPurchase && mergeLastPurchase > keepLastPurchase)
          ? mergeLastPurchase
          : keepLastPurchase;

      await tx.customer.update({
        where: { id: keepId },
        data: {
          creditBalance: { increment: creditTransferred },
          totalSpent: { increment: merge.totalSpent },
          lastPurchaseAt,
          ...(loginTransferred
            ? {
                username: merge.username,
                passwordHash: merge.passwordHash,
                lastLoginAt: merge.lastLoginAt,
              }
            : {}),
        },
      });

      await tx.customer.delete({ where: { id: mergeId } });
    });

    return { ok: true, keptName: keep.name, mergedName: merge.name, creditTransferred, loginTransferred };
  } catch {
    return { ok: false, error: "Não foi possível mesclar os cadastros. Tente novamente." };
  }
}
