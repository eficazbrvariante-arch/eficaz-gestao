import Link from "next/link";
import type { Viewport } from "next";
import { requireTenant } from "@/lib/session";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { canApplyDiscount, canDiscountFreely, canManageFiado, canRecordCashMovement, canReviewPdvNotices, canSell, canSetInitialPriceAtPdv } from "@/lib/permissions";
import { getOpenCashRegister } from "@/modules/cash/cash-service";
import { getBirthdayAlerts, type BirthdayAlert } from "@/modules/customers/birthday-service";
import { countPendingConvenioMembers } from "@/modules/convenios/convenio-member-review-service";
import { formatDateTime, todayISO, periodRange, currentMonthStartISO } from "@/lib/format";
import { getCommissionRanking } from "@/modules/employees/commission-service";
import { getSellerTierProgressByUsers } from "@/modules/employees/commission-tier-service";
import { RankingComissaoMatrix, type RankingComissaoRow } from "../colaboradores/ranking-comissao/ranking-comissao-matrix";
import { listActiveEmployeesAction } from "../ponto/actions";
import { PdvScreen } from "./pdv-screen";
import { PdvScreenAdmin } from "./pdv-screen-admin";
import { PdvNoticesPanel } from "./notices-panel";
import { PdvNoticesCard } from "../dashboard/pdv-notices-card";
import { getPdvNoticesOverview, listRecentPdvNotices } from "@/modules/pdv-notices/pdv-notice-service";

// Trava o zoom só nesta rota: o PDV é operado por toque rápido e um pinch
// acidental durante uma venda não pode distorcer o layout dos botões.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

/**
 * O nome do aniversariante abre a conversa no WhatsApp (pedido do dono,
 * 29/12/2026). No dia, a mensagem já vem escrita, mas só vai se a pessoa
 * enviar. Sem telefone no cadastro, abre o cadastro para completar.
 */
function BirthdayContact({ alert, storeName }: { alert: BirthdayAlert; storeName: string }) {
  const className = "inline-flex min-h-6 items-center font-semibold underline underline-offset-2 hover:no-underline";
  if (!alert.whatsapp) {
    return (
      <>
        <Link href={`/clientes/${alert.id}`} className={className}>
          {alert.name}
        </Link>{" "}
        (sem WhatsApp no cadastro)
      </>
    );
  }
  const greeting = `Olá, ${alert.name.trim().split(/\s+/)[0]}!`;
  return (
    <a
      href={buildWhatsappLink(
        alert.whatsapp,
        alert.when === "today" ? `${greeting} A equipe da ${storeName} deseja a você um feliz aniversário! 🎉` : `${greeting} `
      )}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {alert.name}
      <span className="sr-only"> (abre a conversa no WhatsApp)</span>
    </a>
  );
}

export default async function PdvPage() {
  const { user, tenant } = await requireTenant();

  if (!canSell(user.role)) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-muted shadow-sm">
        Seu perfil não tem permissão para realizar vendas no PDV.
      </div>
    );
  }

  const [register, ledgerEmployees, recentNotices, allNotices] = await Promise.all([
    getOpenCashRegister(user.tenantId),
    listActiveEmployeesAction(),
    listRecentPdvNotices(user.tenantId),
    canReviewPdvNotices(user.role) ? getPdvNoticesOverview(user.tenantId) : null,
  ]);
  // Também com o caixa fechado: dá para avisar antes de abrir ou depois de fechar.
  const noticesPanel = (
    <>
      {allNotices && <PdvNoticesCard initial={allNotices} className="mt-6 print:hidden" />}
      <PdvNoticesPanel employees={ledgerEmployees} initialNotices={recentNotices} />
    </>
  );
  const isAdmin = user.role === "ADMIN";
  const ScreenForRole = isAdmin ? PdvScreenAdmin : PdvScreen;

  if (!register) {
    return (
      <div>
        <h1 className="mb-1 text-xl font-semibold text-foreground">PDV</h1>
        <p className="mb-6 text-sm text-text-muted">
          É necessário abrir o caixa antes de registrar vendas.
        </p>
        <div className="max-w-md rounded-xl border border-warning/25 bg-warning/10 p-6">
          <p className="mb-4 text-sm text-warning">
            Nenhum caixa aberto no momento. Abra o caixa informando o valor inicial da gaveta.
          </p>
          <Link
            href="/caixa"
            className="inline-block rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background hover:opacity-90"
          >
            Abrir caixa
          </Link>
        </div>
        {noticesPanel}
      </div>
    );
  }

  const [birthdayAlerts, pendingConvenioSignups] = await Promise.all([
    getBirthdayAlerts(user.tenantId),
    countPendingConvenioMembers(user.tenantId),
  ]);

  // Permanente por padrão — só pula a consulta quando o Admin desligou o
  // botão em "Ranking de Comissão" (interruptor temporário, ex.: pra não
  // gerar expectativa/ansiedade durante o dia). Período fixo do dia 1 do
  // mês até hoje: é uma vitrine ao vivo do mês corrente, diferente do
  // painel administrativo (que olha qualquer intervalo escolhido). Nunca
  // rotula como "hoje" — o valor acumulado do mês é bem maior que o de um
  // dia só, e rotular errado passa a impressão de que o dia teve um volume
  // fora do normal.
  let pdvRanking: RankingComissaoRow[] = [];
  const monthStart = currentMonthStartISO();
  const today = todayISO();
  if (tenant.pdvRankingEnabled) {
    const { start, end } = periodRange(monthStart, today);
    const ranking = await getCommissionRanking(user.tenantId, { start, end });
    const tierProgressByUser = await getSellerTierProgressByUsers(
      user.tenantId,
      ranking.map((row) => row.userId),
      monthStart
    );
    pdvRanking = ranking.map((row) => ({ ...row, tierProgress: tierProgressByUser.get(row.userId) ?? null }));
  }

  return (
    <div>
      {/* Cabeçalho numa linha só: o título em duas linhas com os botões numa
          terceira custava ~70px de altura em cima da área operacional. O
          "caixa aberto por / em" continua inteiro, só que ao lado do título. */}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        {/* O "caixa aberto por" é irmão do h1, não filho: dentro dele, o
            título acessível da página viraria "PDV · caixa aberto por ... em
            ...". Visualmente continuam na mesma linha. */}
        <div className="flex flex-wrap items-baseline gap-x-2">
          {isAdmin ? (
            <h1 className="text-2xl font-bold text-foreground">
              Vender <span className="text-brand">(PDV)</span>
            </h1>
          ) : (
            <h1 className="text-lg font-semibold text-foreground">PDV</h1>
          )}
          <p className="text-sm text-text-muted">
            caixa aberto por {register.openedBy.name} em {formatDateTime(register.openedAt)}
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Link
            href="/vendas"
            className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium text-text-secondary hover:bg-surface-hover"
          >
            Vendas
          </Link>
          <Link
            href="/caixa"
            className="rounded-md border border-border bg-surface px-3 py-1.5 font-medium text-text-secondary hover:bg-surface-hover"
          >
            Caixa
          </Link>
        </div>
      </div>

      {birthdayAlerts.length > 0 && (
        <div className="mb-3 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-sm text-warning">
          {birthdayAlerts.map((alert) => (
            <p key={alert.id}>
              {alert.when === "today" ? "Hoje" : "Amanhã"} é aniversário de{" "}
              <BirthdayContact alert={alert} storeName={tenant.tradeName || tenant.name} />
              {alert.when === "today" ? "!" : "."}
            </p>
          ))}
        </div>
      )}

      {/* Visual novo (estilo portal do representante) só para o Administrador;
          vendedores e gerentes seguem no PDV de sempre — pedido do dono. */}
      <ScreenForRole
        canDiscount={canApplyDiscount(user.role)}
        canDiscountFreely={canDiscountFreely(user.role)}
        canFiado={canManageFiado(user.role)}
        canMoveCash={canRecordCashMovement(user.role)}
        canSetInitialPrice={canSetInitialPriceAtPdv(user.role)}
        autoPrintReceipt={tenant.autoPrintReceipt}
        creditoEficazSurchargePercent={Number(tenant.creditoEficazSurchargePercent)}
        pendingConvenioSignups={pendingConvenioSignups}
        ledgerEmployees={ledgerEmployees}
      />

      {noticesPanel}

      {/* Rodapé, nunca a área operacional do topo — permanente por padrão,
          some só se o Admin desligar o botão em "Ranking de Comissão". */}
      {tenant.pdvRankingEnabled && (
        <div className="mt-6">
          <h2 className="mb-3 text-sm font-semibold text-foreground">Ranking de Comissão de venda do mês</h2>
          <RankingComissaoMatrix rows={pdvRanking} period={{ from: monthStart, to: today }} tierMonthISO={monthStart} />
        </div>
      )}
    </div>
  );
}
