import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Backpack, ClipboardCheck, Globe, HandCoins, History, Package, Receipt, Truck, User, Wallet } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canEditBrMobile, canManageBrMobile, canManageBrMobileMoney } from "@/lib/permissions";
import { formatBRL, formatDateTime } from "@/lib/format";
import { formatCustomerPhone, PDV_PAYMENT_METHODS } from "@/lib/validations/display";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getBackpack, getMobileLimit, listShippableProducts } from "@/modules/br-mobile/mobile-service";
import { getMobileEarnings, getOpenBalance, listMobileRestocks } from "@/modules/br-mobile/mobile-sales-service";
import { listResellerSales } from "@/modules/reseller-portal/pdv-service";
import { formatCpf, maskCpf } from "@/modules/br-mobile/mobile-code";
import { listStockChecks } from "@/modules/br-mobile/stock-check-service";
import { getExitPendencies } from "@/modules/finance/partner-exit";
import { listShipments } from "@/modules/br-mobile/shipment-service";
import { SectionTitle, StatTile } from "../../dashboard/dashboard-ui";
import { EditPanel } from "../../expositores/edit-panel";
import { PortalAccessForm } from "../../expositores/portal-access-form";
import { PortalPinForm } from "../../expositores/portal-pin-form";
import { BackLink, SectionHeader, SummaryList } from "../../expositores/section-ui";
import { RESELLER_STATUS_BADGE, RESELLER_STATUS_LABELS } from "../../expositores/labels";
import { CATEGORY_LABELS, CHECK_REASONS, PAYMENT_LABELS, SHIPMENT_STATUS } from "../labels";
import { PersonForm } from "../person-form";
import { NoBrMobilePermission, PersonPhoto } from "../ui";
import { MissingForm } from "./missing-form";
import { StockCheckForm } from "./stock-check-form";
import { LossForm } from "./loss-form";
import { ReturnButton } from "./return-button";
import { CancelShipmentButton } from "./cancel-shipment-button";
import { ShipmentForm } from "./shipment-form";

const MOBILE_STATUS = ["ACTIVE", "SUSPENDED", "CLOSING", "INACTIVE"] as const;

export default async function MotoboyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  if (!canManageBrMobile(user.role)) return <NoBrMobilePermission />;
  const canEdit = canEditBrMobile(user.role);
  const seesMoney = canManageBrMobileMoney(user.role);

  const person = await prisma.reseller.findFirst({ where: { id, tenantId: user.tenantId, channel: "MOBILE" } });
  if (!person) notFound();
  const active = person.status === "ACTIVE";
  const status = MOBILE_STATUS.find((value) => value === person.status) ?? "ACTIVE";
  const [checks, pendencies, limit, backpack, shipments, products, headerList, sales, earnings, balance, [request]] = await Promise.all([
    listStockChecks(user.tenantId, id, 3),
    person.status === "CLOSING" ? getExitPendencies(user.tenantId, id) : null,
    getMobileLimit(user.tenantId, id),
    getBackpack(user.tenantId, id),
    listShipments(user.tenantId, id),
    active ? listShippableProducts(user.tenantId, id) : [],
    headers(),
    listResellerSales(user.tenantId, id, 20),
    getMobileEarnings(user.tenantId, id),
    getOpenBalance(user.tenantId, id),
    listMobileRestocks(user.tenantId, id, { onlyOpen: true, take: 1 }),
  ]);

  const host = headerList.get("host") ?? "app.eficazbr.com.br";
  const proto = headerList.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const access = !person.portalPasswordHash
    ? { label: "Sem acesso criado", variant: "warning" as const }
    : person.portalEnabled && person.status !== "INACTIVE"
      ? { label: "Acesso liberado", variant: "success" as const }
      : { label: "Acesso bloqueado", variant: "neutral" as const };
  const units = backpack.reduce((acc, i) => acc + i.quantity, 0);
  const cpf = person.document ?? "";

  return (
    <div data-mve="M9" className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            <PersonPhoto url={person.photoUrl} name={person.name} large />
            <span>
              <span className="block text-xl font-bold">{person.name}</span>
              <span className="flex flex-wrap items-center gap-2 text-sm font-normal text-text-secondary">
                {person.mobileCode}
                <Badge variant={RESELLER_STATUS_BADGE[person.status]}>{RESELLER_STATUS_LABELS[person.status]}</Badge>
              </span>
            </span>
          </span>
        }
        actions={
          <>
            {seesMoney && (
              <Link
                href={`/br-mobile/${id}/acerto`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-brand-contrast hover:bg-brand-hover"
              >
                <HandCoins aria-hidden="true" className="h-4 w-4" />
                Fazer acerto
              </Link>
            )}
            <BackLink href="/br-mobile" />
          </>
        }
      />

      {pendencies && (
        <div className="rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <p className="font-semibold">{pendencies.length > 0 ? "Para encerrar, falta resolver:" : "Tudo resolvido. Já dá para mudar para Encerrado."}</p>
          <ul className="list-inside list-disc">
            {pendencies.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}

      <section aria-label="Resumo" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Na mochila (repasse)" value={formatBRL(limit.backpack)} tone="blue" icon={Backpack}>
          <p className="mt-1 text-xs text-text-secondary">{units} un. já confirmadas</p>
        </StatTile>
        <StatTile label="A caminho (repasse)" value={formatBRL(limit.inTransit)} tone="amber" icon={Truck}>
          <p className="mt-1 text-xs text-text-secondary">Falta ele confirmar</p>
        </StatTile>
        <StatTile label="Limite" value={formatBRL(limit.limit)} tone="violet" icon={Wallet}>
          <p className="mt-1 text-xs text-text-secondary">Usado: {formatBRL(limit.used)}</p>
        </StatTile>
        <StatTile label="Ainda pode levar" value={formatBRL(limit.available)} tone={limit.available > 0 ? "green" : "red"} icon={Package}>
          <p className="mt-1 text-xs text-text-secondary">Limite menos o que está com ele</p>
        </StatTile>
      </section>

      <Card>
        <SectionTitle icon={Truck}>Enviar mercadoria</SectionTitle>
        {active ? (
          <ShipmentForm
            resellerId={id}
            products={products}
            available={limit.available}
            request={request && { id: request.id, sentAt: formatDateTime(request.createdAt), notes: request.notes, items: request.items }}
          />
        ) : (
          <p className="text-sm text-text-secondary">Este motoboy está {RESELLER_STATUS_LABELS[person.status].toLowerCase()}. Volte para Ativo no cadastro para enviar.</p>
        )}
      </Card>

      <Card>
        <SectionTitle icon={Receipt}>Vendas</SectionTitle>
        {seesMoney && <SummaryList
          items={[
            { label: "Vendido hoje", value: `${formatBRL(earnings.today.total)} · ganho dele ${formatBRL(earnings.today.gain)}` },
            { label: "Vendido no mês", value: `${formatBRL(earnings.month.total)} · ganho dele ${formatBRL(earnings.month.gain)}` },
            { label: "Dinheiro que está com ele", value: formatBRL(balance.cash) },
            {
              label: balance.due < 0 ? "A loja paga a ele" : "Ele entrega à loja",
              value: formatBRL(Math.abs(balance.due)),
            },
          ]}
        />}
        {sales.length === 0 ? (
          <p className="mt-3 text-sm text-text-secondary">Nenhuma venda ainda.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border text-sm">
            {sales.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-foreground">{s.items}</span>
                  <span className="block text-text-secondary">
                    {formatDateTime(s.createdAt)} · nº {s.number} · {PAYMENT_LABELS[s.paymentMethod] ?? s.paymentMethod}
                  </span>
                </span>
                {s.status === "CANCELED" && <Badge variant="danger">Cancelada</Badge>}
                {s.machineMissing && <Badge variant="warning">Não caiu na maquininha</Badge>}
                <span className="text-right">
                  <span className="block font-bold tabular-nums text-foreground">{formatBRL(s.total)}</span>
                  <span className="block text-xs text-text-secondary">ganho dele {formatBRL(s.gain)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <SectionTitle icon={History}>Envios</SectionTitle>
          {shipments.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum envio ainda.</p>
          ) : (
            <ul className="space-y-3">
              {shipments.map((s) => (
                <li key={s.id} className="rounded-xl border border-border bg-surface-elevated p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{formatDateTime(s.createdAt)}</span>
                    <Badge variant={SHIPMENT_STATUS[s.status].variant}>{SHIPMENT_STATUS[s.status].label}</Badge>
                  </div>
                  <p className="text-xs text-text-secondary">Enviado por {s.createdByName}</p>
                  {s.receivedAt && <p className="text-xs text-text-secondary">Confirmado em {formatDateTime(s.receivedAt)}</p>}
                  <ul className="mt-2 text-foreground">
                    {s.items.map((i) => (
                      <li key={i.productId}>
                        {i.quantity}x {i.name} · {formatBRL(i.price)}
                        {i.received !== null && i.received < i.quantity && <strong> · chegaram {i.received}</strong>}
                      </li>
                    ))}
                  </ul>
                  {s.problemNote && (
                    <p className="mt-2 rounded-lg border border-danger/50 bg-danger/10 px-3 py-2 text-foreground">
                      <strong>Ele avisou:</strong> {s.problemNote}
                    </p>
                  )}
                  {s.resolution && (
                    <p className="mt-2 text-foreground">
                      {s.missing} un. {s.resolution.kind === "STOCK" ? "voltaram ao estoque da loja" : "ficaram como perda da loja"}, por {s.resolution.by} em{" "}
                      {formatDateTime(s.resolution.at)}: {s.resolution.note}
                    </p>
                  )}
                  {s.status === "PROBLEM" && s.counted && seesMoney && <MissingForm shipmentId={s.id} missing={s.missing} />}
                  {(s.status === "PENDING" || (s.status === "PROBLEM" && !s.counted)) && <CancelShipmentButton shipmentId={s.id} units={s.units} />}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <SectionHeader
            icon={Backpack}
            title="Na mochila agora"
            action={
              backpack.length > 0 && (
                <span className="flex flex-wrap gap-2">
                  <EditPanel title="Conferir mochila" description="Conte com ele na frente." label="Conferir mochila" icon={<ClipboardCheck aria-hidden="true" className="h-4 w-4" />}>
                    <StockCheckForm resellerId={id} products={backpack.map(({ productId, name, quantity }) => ({ productId, name, quantity }))} />
                  </EditPanel>
                  {seesMoney && (
                    <EditPanel title="Registrar perda" description="Produto danificado, perdido ou furtado. Sai da mochila dele." label="Registrar perda">
                      <LossForm resellerId={id} products={backpack.map(({ productId, name, quantity, transfer }) => ({ productId, name, quantity, transfer }))} />
                    </EditPanel>
                  )}
                </span>
              )
            }
          />
          {backpack.length === 0 ? (
            <p className="text-sm text-text-secondary">Mochila vazia.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {backpack.map((i) => (
                <li key={i.productId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-foreground">
                      {i.quantity}x {i.name}
                    </span>
                    <span className="block text-text-secondary">
                      Venda {formatBRL(i.price)} · Repasse {formatBRL(i.transfer)} · Ganho dele {formatBRL(i.gain)}
                    </span>
                  </span>
                  <ReturnButton resellerId={id} productId={i.productId} name={i.name} max={i.quantity} />
                </li>
              ))}
            </ul>
          )}
          {checks.length > 0 && (
            <div className="mt-4 border-t border-border pt-4 text-sm">
              <h3 className="font-semibold text-foreground">Últimas conferências</h3>
              <ul className="divide-y divide-border">
                {checks.map((c) => (
                  <li key={c.id} className="py-3">
                    <p className="text-foreground">
                      {formatDateTime(c.createdAt)} · {c.createdByName} · {c.differences.length === 0 ? "tudo bateu" : `${c.differences.length} com diferença`}
                    </p>
                    {c.differences.map((d) => (
                      <p key={d.id} className="text-text-secondary">
                        {d.name}: sistema {d.expected}, contado {d.found} · {CHECK_REASONS[d.classification ?? ""]} · venda {formatBRL(Math.abs(d.retail))}
                        {seesMoney && ` · custo ${formatBRL(Math.abs(d.cost))}`}
                      </p>
                    ))}
                    {c.notes && <p className="text-text-secondary">{c.notes}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader
            icon={User}
            title="Cadastro"
            action={
              canEdit && (
                <EditPanel title={`Dados de ${person.name}`}>
                  <PersonForm
                    id={id}
                    defaultValues={{
                      name: person.name,
                      document: formatCpf(cpf),
                      phone: person.phone ? formatCustomerPhone(person.phone) : "",
                      addressCity: person.addressCity ?? "",
                      photoUrl: person.photoUrl ?? "",
                      pixKey: person.pixKey ?? "",
                      motoModel: person.motoModel ?? "",
                      motoColor: person.motoColor ?? "",
                      motoPlate: person.motoPlate ?? "",
                      mobileCategory: person.mobileCategory ?? "MOTOBOY",
                      mobilePayments: PDV_PAYMENT_METHODS.filter((m) => person.mobilePayments.includes(m)),
                      status,
                      creditLimit: Number(person.creditLimit ?? 0),
                      notes: person.notes ?? "",
                    }}
                  />
                </EditPanel>
              )
            }
          />
          <SummaryList
            items={[
              { label: "WhatsApp", value: person.phone && formatCustomerPhone(person.phone) },
              { label: "Cidade", value: person.addressCity },
              { label: "CPF", value: canEdit ? formatCpf(cpf) : maskCpf(cpf) },
              { label: "Chave Pix", value: canEdit ? person.pixKey : person.pixKey ? "Só o Administrador vê" : null },
              { label: "Tipo", value: CATEGORY_LABELS[person.mobileCategory ?? "MOTOBOY"] },
              { label: "Moto", value: [person.motoModel, person.motoColor].filter(Boolean).join(" · ") },
              { label: "Placa da moto", value: person.motoPlate },
              { label: "Pode receber em", value: person.mobilePayments.map((m) => PAYMENT_LABELS[m] ?? m).join(", ") },
              { label: "Observações", value: person.notes, full: true },
            ]}
          />
        </Card>

        <Card>
          <SectionHeader
            icon={Globe}
            title="Acesso dele pelo celular"
            action={
              canEdit && (
                <EditPanel
                  title={`Acesso de ${person.name}`}
                  description="Usuário, senha e envio pelo WhatsApp."
                  label={person.portalPasswordHash ? "Editar ou enviar acesso" : "Criar acesso"}
                >
                  <PortalAccessForm
                    resellerId={id}
                    resellerName={person.name}
                    phone={person.phone}
                    loginUrl={`${proto}://${host}/representante/entrar`}
                    current={{
                      username: person.portalUsername,
                      enabled: person.portalEnabled,
                      hasPassword: !!person.portalPasswordHash,
                      lastLoginAt: person.portalLastLoginAt ? formatDateTime(person.portalLastLoginAt) : null,
                    }}
                    welcome="Olá! Seu acesso ao BR Mobile da Eficaz BR está liberado."
                    closing="Lá você confirma a mercadoria, registra suas vendas e vê seus ganhos."
                  />
                </EditPanel>
              )
            }
          />
          <SummaryList
            items={[
              { label: "Situação", value: <Badge variant={access.variant}>{access.label}</Badge> },
              { label: "Usuário", value: person.portalUsername },
              { label: "PIN do Painel", value: person.portalPinHash ? "Criado" : "Ele cria no primeiro acesso" },
              {
                label: "Último acesso",
                value: person.portalLastLoginAt ? formatDateTime(person.portalLastLoginAt) : "Ainda não entrou",
                full: true,
              },
            ]}
          />
          {canEdit && person.portalPasswordHash && (
            <div className="mt-4">
              <EditPanel title="PIN do Painel" label={person.portalPinHash ? "Trocar PIN" : "Criar PIN"}>
                <PortalPinForm resellerId={id} hasPin={!!person.portalPinHash} />
              </EditPanel>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
