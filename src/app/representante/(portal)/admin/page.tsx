import Link from "next/link";
import { Box, Coins, Handshake, Package, ShoppingCart, Store, TrendingUp } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { getResellerAdminOverview } from "@/modules/reseller-portal/pdv-service";
import { getResellerFinancialPosition } from "@/modules/displays/display-service";
import { PortalCard, PortalPageTitle, PortalStat } from "../../portal-shell";
import { adminGate } from "./admin-gate";
import { AccountStatus } from "../account-status";

function ValueBox({ label, value, gain }: { label: string; value: string; gain?: boolean }) {
  return (
    <div
      className={`rounded-xl border-2 px-3 py-2 ${gain ? "border-green-500 bg-green-50" : "border-neutral-200 bg-white"}`}
    >
      <p className={`whitespace-nowrap text-xs font-medium ${gain ? "text-green-800" : "text-neutral-600"}`}>{label}</p>
      <p className={`text-lg font-bold ${gain ? "text-green-700" : "text-neutral-900"}`}>{value}</p>
    </div>
  );
}

function AccountValue({ label, value, gain }: { label: string; value: number; gain?: boolean }) {
  return (
    <div className="rounded-xl bg-neutral-50 px-4 py-3">
      <dt className="text-sm text-neutral-600">{label}</dt>
      <dd className={`text-xl font-bold tabular-nums ${gain ? "text-green-700" : "text-neutral-900"}`}>{formatBRL(value)}</dd>
    </div>
  );
}

export default async function RepresentanteAdminPage() {
  const { session, gate } = await adminGate();
  if (!session) return gate;
  const [data, finance] = await Promise.all([
    getResellerAdminOverview(session.tenantId, session.resellerId),
    getResellerFinancialPosition(session.tenantId, session.resellerId),
  ]);

  const { account } = data;

  return (
    <div className="space-y-6">
      <PortalPageTitle title={`Olá, ${session.name}!`} description="Acompanhe suas vendas e seus ganhos." />

      {(finance.overdue || finance.overLimit || finance.nearLimit) && (
        <div
          className={`rounded-xl border-2 p-4 text-sm ${finance.overdue || finance.overLimit ? "border-red-300 bg-red-50 text-red-800" : "border-amber-300 bg-amber-50 text-amber-900"}`}
          role="alert"
        >
          {finance.overdue && <p className="font-semibold">Você tem acerto vencido: {formatBRL(finance.overdueAmount)}.</p>}
          {finance.overLimit ? (
            <p className="font-semibold">
              Limite de crédito excedido: {formatBRL(finance.exposure)} de {formatBRL(finance.creditLimit ?? 0)}.
            </p>
          ) : (
            finance.nearLimit && (
              <p>
                Perto do limite de crédito: {formatBRL(finance.exposure)} de {formatBRL(finance.creditLimit ?? 0)}.
              </p>
            )
          )}
          {finance.restockBlockedReason && (
            <p className="mt-1">Pedidos de reposição estão bloqueados até regularizar. Fale com a Eficaz BR.</p>
          )}
        </div>
      )}

      <PortalCard icon={<Handshake className="h-6 w-6" />} title="Minha conta com a Eficaz BR" actions={<AccountStatus balance={account.balance} overdue={finance.overdue} />}>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <AccountValue label="Total vendido" value={account.totalSold} />
          <AccountValue label="Seus ganhos" value={account.commission} gain />
          <AccountValue label="Já caiu na Eficaz BR (cartão)" value={account.receivedByStore} />
          <AccountValue label="Está com você (dinheiro e Pix)" value={account.heldByPartner} />
        </dl>
        <p className="mt-4 text-lg font-semibold text-neutral-900">
          {account.balance > 0 ? "Você precisa repassar" : account.balance < 0 ? "Você tem a receber" : "Nada a repassar"}
          <span className="block text-3xl font-bold tabular-nums">{formatBRL(Math.abs(account.balance))}</span>
        </p>
        <p className="mt-1 text-sm text-neutral-600">
          Conta das {data.pending.unsettledSales} venda(s) ainda sem acerto.
          {account.previous > 0 && ` Mais ${formatBRL(account.previous)} de acertos anteriores.`}
          {account.previous < 0 && ` Menos ${formatBRL(-account.previous)} que você já tinha entregado a mais.`}
        </p>
      </PortalCard>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <PortalStat icon={<Box className="h-6 w-6" />} label="Produtos no expositor" value={`${data.stock.units} unidades`} />
        <PortalStat
          icon={<ShoppingCart className="h-6 w-6" />}
          label="Potencial de vendas"
          value={formatBRL(data.stock.potentialRevenue)}
        />
        <PortalStat
          icon={<Coins className="h-6 w-6" />}
          label="Seu ganho potencial"
          value={formatBRL(data.stock.potentialGain)}
          tone="gain"
        />
        <PortalStat
          icon={<TrendingUp className="h-6 w-6" />}
          label="Ganhos realizados no mês"
          value={formatBRL(data.realized.monthGain)}
          hint={`${data.realized.monthItems} un. vendidas · ${formatBRL(data.realized.monthTotal)} em vendas`}
          tone="gain"
        />
        <PortalStat
          icon={<Coins className="h-6 w-6" />}
          label="Ganhos realizados (total)"
          value={formatBRL(data.realized.gain)}
          tone="gain"
        />
      </div>

      {data.displays.length === 0 ? (
        <PortalCard>
          <p className="text-neutral-600">Nenhum expositor instalado no seu ponto ainda.</p>
        </PortalCard>
      ) : (
        data.displays.map((d) => (
          <PortalCard
            key={d.id}
            icon={<Store className="h-6 w-6" />}
            title={
              <span>
                {d.label}
                {d.location && <span className="text-base font-normal text-neutral-500"> · {d.location}</span>}
              </span>
            }
            actions={
              <Link
                href={`/representante/admin/reposicao?expositor=${d.id}`}
                className="flex items-center gap-2 rounded-xl border-2 border-green-600 px-4 py-2 text-sm font-semibold text-green-700 hover:bg-green-50"
              >
                <Package className="h-4 w-4" />
                Pedir reposição
              </Link>
            }
          >
            {d.items.length === 0 ? (
              <p className="text-neutral-600">Expositor vazio no momento.</p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {d.items.map((item) => (
                  <li key={item.productId} className="flex flex-col gap-3 py-4 xl:flex-row xl:items-center">
                    <div className="flex items-center gap-3 xl:w-64">
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50">
                        {item.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.imageUrl} alt="" className="h-full w-full object-contain" loading="lazy" />
                        ) : (
                          <Package className="h-6 w-6 text-neutral-300" />
                        )}
                      </div>
                      <div>
                        <p className="font-semibold text-neutral-900">{item.name}</p>
                        <span className="mt-1 inline-block rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                          {item.quantity} em estoque
                        </span>
                      </div>
                    </div>
                    <div className="grid flex-1 grid-cols-1 gap-2 min-[480px]:grid-cols-3">
                      <ValueBox label="Preço de venda" value={formatBRL(item.unitPrice)} />
                      <ValueBox label="Repasse à Eficaz BR" value={formatBRL(item.transferPrice)} />
                      <ValueBox label="Seu ganho por venda" value={formatBRL(item.gain)} gain />
                    </div>
                    <p className="rounded-lg bg-green-100 px-3 py-1.5 text-center text-sm font-bold text-green-800 xl:w-36">
                      {item.margin.toLocaleString("pt-BR")}% de ganho
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </PortalCard>
        ))
      )}
    </div>
  );
}
