import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Calculator, CircleCheck, CreditCard, HandCoins, History, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getOpenBalance } from "@/modules/br-mobile/mobile-sales-service";
import { listMissingSales, listMobileLosses, listMobileSettlements, listUncheckedSales } from "@/modules/br-mobile/settlement-service";
import { SectionTitle } from "../../../dashboard/dashboard-ui";
import { BackLink } from "../../../expositores/section-ui";
import { PAYMENT_LABELS } from "../../labels";
import { NoBrMobilePermission } from "../../ui";
import { MachineCheck } from "./machine-check";
import { listDisputes } from "@/modules/finance/sale-dispute";
import { DisputePanel } from "../../../expositores/dispute-panel";
import { PaymentFound, UndoSettlement } from "./reason-panel";
import { SettleForm } from "./settle-form";

export default async function MobileSettlementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canManageBrMobileMoney(user.role)) return <NoBrMobilePermission />;
  const person = await prisma.reseller.findFirst({
    where: { id, tenantId: user.tenantId, channel: "MOBILE" },
    select: { name: true, mobileCode: true, pixKey: true },
  });
  if (!person) notFound();
  const [disputes, missing, balance, unchecked, settlements, losses, openSales] = await Promise.all([
    listDisputes(user.tenantId, id),
    listMissingSales(user.tenantId, id),
    getOpenBalance(user.tenantId, id),
    listUncheckedSales(user.tenantId, id),
    listMobileSettlements(user.tenantId, id),
    listMobileLosses(user.tenantId, id),
    prisma.resellerSale.count({ where: { tenantId: user.tenantId, resellerId: id, status: "COMPLETED", settlementId: null } }),
  ]);
  const nothing = balance.due === 0 && openSales === 0 && losses.every((l) => l.settled);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Acerto com ${person.name}`}
        description={`${person.mobileCode} · ${openSales === 1 ? "1 venda" : `${openSales} vendas`} sem acerto`}
        actions={<BackLink href={`/br-mobile/${id}`} />}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle icon={CreditCard}>1. Conferir a maquininha</SectionTitle>
          {unchecked.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-foreground">
              <CircleCheck aria-hidden="true" className="h-5 w-5 text-success" />
              Nenhum Pix ou cartão para conferir.
            </p>
          ) : (
            <MachineCheck
              resellerId={id}
              sales={unchecked.map((s) => ({
                id: s.id, number: s.number, total: s.total, items: s.items,
                when: formatDateTime(s.createdAt), method: PAYMENT_LABELS[s.paymentMethod] ?? s.paymentMethod,
              }))}
            />
          )}
          {missing.length > 0 && (
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="text-sm font-semibold text-foreground">Não caíram e passaram para dinheiro</h3>
              <ul className="divide-y divide-border text-sm">
                {missing.map((s) => (
                  <li key={s.id} className="space-y-2 py-3">
                    <p className="text-foreground">
                      <strong>{formatBRL(s.total)}</strong> · nº {s.number} · era {PAYMENT_LABELS[s.originalPaymentMethod ?? ""] ?? "outra forma"} ·{" "}
                      {formatDateTime(s.createdAt)}
                    </p>
                    <p className="text-text-secondary">{s.paymentChangeReason}</p>
                    <PaymentFound
                      resellerId={id}
                      saleId={s.id}
                      warning={
                        s.settled
                          ? `Ele já entregou ${formatBRL(s.total)} em dinheiro por esta venda. A loja passa a dever esse valor a ele, no próximo acerto.`
                          : "A venda volta para a forma original e ele não precisa mais entregar esse dinheiro."
                      }
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle icon={Calculator}>2. Conta</SectionTitle>
          <dl className="space-y-2 text-sm">
            <Line label="Dinheiro que está com ele">{formatBRL(balance.cash)}</Line>
            <Line label="Menos o ganho dele">− {formatBRL(balance.gain)}</Line>
            {balance.losses > 0 && <Line label="Mais perdas cobradas dele">+ {formatBRL(balance.losses)}</Line>}
            {balance.previous !== 0 && (
              <Line label={balance.previous > 0 ? "Mais o que ele ficou devendo" : "Menos o que a loja ficou devendo"}>
                {balance.previous > 0 ? "+" : "−"} {formatBRL(Math.abs(balance.previous))}
              </Line>
            )}
          </dl>
          <div className="my-4 rounded-xl border border-brand/60 bg-brand/10 p-4">
            <p className="text-sm text-foreground">{balance.due > 0 ? "Ele entrega à loja" : balance.due < 0 ? "A loja paga a ele" : "Conta zerada"}</p>
            <p className="text-3xl font-black tabular-nums text-foreground">{formatBRL(Math.abs(balance.due))}</p>
          </div>
          {nothing ? (
            <p className="text-sm text-text-secondary">Não tem nada para acertar agora.</p>
          ) : unchecked.length > 0 ? (
            <p className="flex items-start gap-2 text-sm text-foreground">
              <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0 text-warning" />
              Termine a conferência da maquininha para liberar o acerto.
            </p>
          ) : (
            <SettleForm key={balance.due} resellerId={id} due={balance.due} pixKey={person.pixKey} />
          )}
        </Card>

        <Card>
          <SectionTitle icon={History}>Acertos feitos</SectionTitle>
          {settlements.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum acerto ainda.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {settlements.map((s) => (
                <li key={s.id} className="py-3">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
                    <HandCoins aria-hidden="true" className="h-4 w-4 text-brand" />
                    {s.paid === 0 ? "Conta zerada" : s.paid > 0 ? `Ele entregou ${formatBRL(s.paid)}` : `A loja pagou ${formatBRL(-s.paid)}`}
                    {s.undone && <Badge variant="neutral">Desfeito</Badge>}
                    {s.paymentMethod && ` · ${PAYMENT_LABELS[s.paymentMethod] ?? s.paymentMethod}`}
                  </p>
                  <p className="text-text-secondary">
                    Vendido {formatBRL(s.sold)} · ganho dele {formatBRL(s.gain)}
                    {s.losses > 0 && ` · perdas ${formatBRL(s.losses)}`}
                  </p>
                  {s.undone && (
                    <p className="text-foreground">
                      Desfeito por {s.undone.by} em {formatDateTime(s.undone.at)}. Motivo: {s.undone.reason}
                    </p>
                  )}
                  {!s.undone && s.rest !== 0 && (
                    <p className="text-warning">
                      {s.rest > 0 ? "Ele ficou devendo" : "A loja ficou devendo"} {formatBRL(Math.abs(s.rest))}, que passou para o acerto seguinte.
                    </p>
                  )}
                  {s.notes && <p className="text-foreground">{s.notes}</p>}
                  <p className="text-xs text-text-secondary">
                    {formatDateTime(s.createdAt)} · {s.userName}
                  </p>
                  {s.canUndo && (
                    <div className="mt-2">
                      <UndoSettlement
                        resellerId={id}
                        settlementId={s.id}
                        warning={`As vendas deste acerto voltam a ficar em aberto${
                          s.paid > 0
                            ? ` e ${formatBRL(s.paid)} saem do Caixa dos Motoboys`
                            : s.paid < 0
                              ? ` e ${formatBRL(-s.paid)} voltam para o Caixa dos Motoboys`
                              : ""
                        }. O registro original continua no histórico.`}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <SectionTitle icon={TriangleAlert}>Perdas e avarias</SectionTitle>
          {losses.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhuma perda. Para registrar, use “Registrar perda” na mochila dele.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {losses.map((l) => (
                <li key={l.id} className="py-3">
                  <p className="font-semibold text-foreground">
                    {l.quantity}x {l.name} · {l.label}
                  </p>
                  <p className="text-foreground">{l.reason}</p>
                  <p className="text-xs text-text-secondary">
                    {l.charged > 0 ? `Cobrado dele: ${formatBRL(l.charged)}` : "Por conta da loja"} · {formatDateTime(l.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <DisputePanel
        resellerId={id}
        rows={disputes.map((d) => ({
            id: d.id, number: d.number, type: d.type, amount: d.amount, reason: d.reason, when: formatDateTime(d.createdAt),
            by: d.createdByName, resolution: d.resolution, resolvedBy: d.resolvedByName,
          }))}
      />
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-foreground">{label}</dt>
      <dd className="shrink-0 whitespace-nowrap text-base font-bold tabular-nums text-foreground">{children}</dd>
    </div>
  );
}
