import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { formatBRL, formatDate, formatDateTime, formatISODate, nameInitials } from "@/lib/format";
import { canCancelSale, canEditSale, canRestoreSale, canReviseSale, canViewAllSales } from "@/lib/permissions";
import { storeDisplayHost, storeOrigin } from "@/modules/catalog/tenant-resolver";
import { warrantyEndISO } from "@/modules/sales/exchange-origin";
import { getCustomerExchangeOrigins } from "@/modules/sales/exchange-origin-service";
import { RestoreSale } from "./restore-sale";
import { SaleActions } from "./sale-controls";

const METHOD_LABELS: Record<string, string> = {
  CASH: "Dinheiro",
  PIX: "PIX",
  DEBIT: "Cartão de débito",
  CREDIT: "Cartão de crédito",
  STORE_CREDIT: "Crédito de loja",
  FIADO: "Fiado",
  CREDITO_EFICAZ: "Crédito Eficaz",
};

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? "";
}

// Número Eficaz na nota impressa: só os 3 últimos dígitos, o resto com
// asterisco ("EF-000123" → "EF-***123"). Identifica o cliente no balcão sem
// expor nenhum dado pessoal (telefone/CPF ficam só na tela).
function maskedEficazNumber(code: string | null | undefined) {
  if (!code) return null;
  return code.replace(/\d+/, (digits) => "*".repeat(Math.max(0, digits.length - 3)) + digits.slice(-3));
}

/** "RONY · EF-***123" — primeiro nome + código mascarado, o que a nota impressa mostra do cliente. */
function printedCustomerLabel(name: string, eficazNumber: string | null | undefined) {
  const code = maskedEficazNumber(eficazNumber);
  return code ? `${firstName(name)} · ${code}` : firstName(name);
}

export default async function ComprovantePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cancelar?: string }>;
}) {
  const { id } = await params;
  const { cancelar } = await searchParams;
  const user = await requireUser();

  const [sale, tenant] = await Promise.all([
    prisma.sale.findFirst({
      where: { id, tenantId: user.tenantId },
      include: {
        items: { include: { defects: { orderBy: { reportedAt: "asc" } } } },
        payments: true,
        customer: true,
        seller: { select: { name: true } },
        cancelledBy: { select: { name: true } },
        editedBy: { select: { name: true } },
        cashRegister: { select: { status: true } },
        convenioRedemption: {
          include: {
            member: { select: { name: true, customer: { select: { eficazNumber: true } } } },
            convenio: { select: { name: true } },
          },
        },
      },
    }),
    prisma.tenant.findUniqueOrThrow({ where: { id: user.tenantId } }),
  ]);

  if (!sale) notFound();

  // Histórico das edições, com a foto de quem editou: só o Administrador vê.
  const [edits, editPhotos] =
    user.role === "ADMIN"
      ? await Promise.all([
          prisma.saleEdit.findMany({
            where: { saleId: sale.id, tenantId: user.tenantId },
            select: { id: true, userName: true, summary: true, createdAt: true },
            orderBy: { createdAt: "desc" },
          }),
          prisma.saleEdit.findMany({
            where: { saleId: sale.id, tenantId: user.tenantId, photo: { not: null } },
            select: { id: true },
          }),
        ])
      : [[], []];
  const editsWithPhoto = new Set(editPhotos.map((edit) => edit.id));

  // Troca por defeito: a garantia conta da primeira compra. Se a venda inteira
  // repõe produtos de uma mesma compra, a nota impressa sai com a data dela; a
  // data real da troca continua aparecendo na tela.
  const exchangeOrigins = sale.customerId
    ? await getCustomerExchangeOrigins(user.tenantId, sale.customerId)
    : null;
  const saleOrigins = sale.items.flatMap((item) => exchangeOrigins?.get(item.id) ?? []);
  const exchangedUnits = saleOrigins.reduce((sum, o) => sum + o.quantity, 0);
  const soldUnits = sale.items.reduce((sum, item) => sum + item.quantity, 0);
  const originalSale =
    exchangedUnits === soldUnits && new Set(saleOrigins.map((o) => o.sale.id)).size === 1
      ? saleOrigins[0].sale
      : null;

  const siteHost = storeDisplayHost(tenant);
  // Sem `width`: o SVG sai só com `viewBox`, então o tamanho final (tela e
  // impressão) é controlado por CSS em `.receipt-qr` — mesmo princípio já
  // usado no resto do cupom, escala sem perda por ser vetor.
  const siteQrCode = await QRCode.toString(`${storeOrigin(tenant)}/`, {
    type: "svg",
    margin: 0,
  });

  const isCancelled = sale.status === "CANCELLED";
  const canEdit = canEditSale(user.role) && !isCancelled && sale.cashRegister.status === "OPEN";

  const defectItems = sale.items.map((item) => ({
    id: item.id,
    nameSnapshot: item.nameSnapshot,
    remaining: item.quantity - item.defects.reduce((sum, d) => sum + d.quantity, 0),
  }));

  const editableItems = sale.items.map((item) => ({
    id: item.id,
    nameSnapshot: item.nameSnapshot,
    quantity: item.quantity,
    unitPrice: Number(item.unitPrice),
    discount: Number(item.discount),
  }));

  const editablePayments = sale.payments.map((payment) => ({
    id: payment.id,
    method: payment.method,
    amount: Number(payment.amount),
  }));

  // Mesma conta de `cancelSale`: a parte no Crédito Eficaz volta pro limite,
  // só o resto vira crédito de loja.
  const creditoEficazPaid = sale.payments
    .filter((payment) => payment.method === "CREDITO_EFICAZ")
    .reduce((sum, payment) => sum + Number(payment.amount), 0);

  // Crédito de loja (ex.: gerado numa troca) sai abatido do total na nota, e
  // embaixo ficam só as formas em que o cliente pagou o restante.
  const storeCreditPaid = sale.payments
    .filter((payment) => payment.method === "STORE_CREDIT")
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const otherPayments = sale.payments.filter((payment) => payment.method !== "STORE_CREDIT");

  return (
    <div>
      <div className="mb-4 print:hidden">
        <SaleActions
          saleId={sale.id}
          saleTotal={Number(sale.total)}
          totalAdjustment={Number(sale.creditoEficazSurcharge) - Number(sale.convenioDiscount)}
          creditoEficazPaid={creditoEficazPaid}
          existingCustomer={sale.customer ? { id: sale.customer.id, name: sale.customer.name } : null}
          canCancel={canCancelSale(user.role)}
          canEdit={canEdit}
          canRevise={canReviseSale(user.role) && !isCancelled && sale.cashRegister.status === "OPEN"}
          canViewAllSales={canViewAllSales(user.role)}
          isAdmin={user.role === "ADMIN"}
          isCancelled={isCancelled}
          openCancelForm={cancelar === "1"}
          items={isCancelled ? [] : defectItems}
          editableItems={editableItems}
          editablePayments={editablePayments}
        />
      </div>

      {isCancelled && canRestoreSale(user.role) && (
        <div className="mb-4 print:hidden">
          <RestoreSale
            saleId={sale.id}
            total={Number(sale.total)}
            creditBalance={Number(sale.customer?.creditBalance ?? 0)}
            canUseCredit={
              Number(sale.customer?.creditBalance ?? 0) >= Number(sale.total) &&
              !sale.payments.some((payment) => payment.method === "STORE_CREDIT")
            }
          />
        </div>
      )}

      {edits.length > 0 && (
        <section className="mb-4 max-w-2xl rounded-xl border border-border bg-surface p-4 shadow-sm print:hidden">
          <h2 className="mb-1 text-base font-semibold text-foreground">Edições desta venda</h2>
          <ul className="divide-y divide-border">
            {edits.map((edit) => (
              <li key={edit.id} className="flex gap-4 py-3">
                {editsWithPhoto.has(edit.id) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- rota protegida, só o Administrador vê
                  <img
                    src={`/api/vendas/edicoes/${edit.id}/foto`}
                    alt={`Foto de ${edit.userName} ao salvar a edição`}
                    className="h-28 w-28 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <span className="grid h-28 w-28 shrink-0 place-items-center rounded-md border border-border text-xs text-text-secondary">
                    Sem foto
                  </span>
                )}
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-foreground">{edit.userName}</p>
                  <p className="text-text-secondary">{formatDateTime(edit.createdAt)}</p>
                  <p className="mt-1 whitespace-pre-line text-foreground">{edit.summary}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Comprovante */}
      <div
        id="recibo"
        className="max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:max-w-none print:border-0 print:shadow-none"
      >
        <div className="mb-4 border-b border-dashed border-slate-300 pb-4 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            {tenant.tradeName || tenant.name}
          </h2>
          {tenant.document && <p className="text-xs text-slate-500">CNPJ {tenant.document}</p>}
          {tenant.addressStreet && (
            <p className="text-xs text-slate-500">
              {tenant.addressStreet}
              {tenant.addressNumber ? `, ${tenant.addressNumber}` : ""}
              {tenant.addressCity ? ` - ${tenant.addressCity}` : ""}
            </p>
          )}
          {tenant.phone && <p className="text-xs text-slate-500">Tel. {tenant.phone}</p>}
          {siteHost && <p className="text-xs text-slate-500">{siteHost}</p>}
          <div
            className="receipt-qr mt-2 flex justify-center"
            dangerouslySetInnerHTML={{ __html: siteQrCode }}
          />
        </div>

        {isCancelled && (
          <div className="mb-4 rounded border border-red-300 bg-red-50 p-2 text-center">
            <p className="text-sm font-semibold text-red-800">VENDA CANCELADA</p>
            <p className="text-xs text-red-700">{sale.cancelReason}</p>
            <p className="mt-1 text-xs text-red-600">
              {sale.cancelledBy?.name}
              {sale.cancelledAt ? ` · ${formatDateTime(sale.cancelledAt)}` : ""}
            </p>
          </div>
        )}

        {sale.editedAt && (
          <div className="mb-4 rounded border border-amber-300 bg-amber-50 p-2 text-center">
            <p className="text-xs font-medium text-amber-800">
              Nota editada por {sale.editedBy?.name} em {formatDateTime(sale.editedAt)}
            </p>
          </div>
        )}

        <div className="mb-4 space-y-0.5 text-xs text-slate-600">
          <div>
            <span>Venda </span>
            <span className="font-medium text-slate-900">#{sale.number}</span>
          </div>
          <div className="flex justify-between">
            <span>Data</span>
            <span className={originalSale ? "print:hidden" : undefined}>{formatDateTime(sale.createdAt)}</span>
            {originalSale && (
              <span className="hidden print:inline">{formatDateTime(originalSale.createdAt)}</span>
            )}
          </div>
          {originalSale && (
            <div className="flex justify-between print:hidden">
              <span>Data que sai na nota impressa</span>
              <span className="font-medium text-slate-900">{formatDateTime(originalSale.createdAt)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>Vendedor</span>
            <span>{nameInitials(sale.seller.name)}</span>
          </div>
        </div>

        <table className="mb-4 w-full border-t border-dashed border-slate-300 pt-2 text-xs">
          <colgroup>
            <col className="col-item" />
            <col className="col-qty" />
            <col className="col-unit" />
            <col className="col-gap" />
            <col className="col-total" />
          </colgroup>
          <thead>
            <tr className="text-left text-slate-500">
              <th className="py-2 font-medium">Item</th>
              <th className="py-2 text-center font-medium">Qtd</th>
              <th className="py-2 text-right font-medium">Unit.</th>
              <th className="py-2"></th>
              <th className="py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((item) => {
              const defectQty = item.defects.reduce((sum, d) => sum + d.quantity, 0);
              const origins = exchangeOrigins?.get(item.id) ?? [];
              // Item trocado nesta nota: a garantia dele vem da primeira compra.
              const firstPurchase = origins[0]?.sale.createdAt ?? sale.createdAt;
              return (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="py-1.5 text-slate-900">
                    {item.nameSnapshot}
                    {defectQty > 0 && (
                      <span className="ml-1.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                        Trocado por defeito
                        {defectQty < item.quantity ? ` (${defectQty}/${item.quantity})` : ""}
                      </span>
                    )}
                    {/* Só na tela: quando cada troca aconteceu. */}
                    {item.defects.map((d) => (
                      <span key={d.id} className="block text-[11px] text-slate-600 print:hidden">
                        Este produto foi trocado em {formatDateTime(d.reportedAt)}
                      </span>
                    ))}
                    {origins.map((o, index) => (
                      <span key={index} className="block text-[11px] text-slate-600">
                        Troca na garantia da venda #{o.sale.number}
                        {o.quantity < item.quantity ? ` (${o.quantity}/${item.quantity})` : ""}
                        <span className="print:hidden"> · feita em {formatDateTime(o.exchangedAt)}</span>
                      </span>
                    ))}
                    {(defectQty > 0 || origins.length > 0) && (
                      <span className="block text-[11px] text-slate-700">
                        Garantia conta da primeira compra: {formatDate(firstPurchase)} até{" "}
                        {formatISODate(warrantyEndISO(firstPurchase))}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-center text-slate-600">{item.quantity}</td>
                  <td className="py-1.5 text-right text-slate-600">{formatBRL(item.unitPrice)}</td>
                  <td className="py-1.5"></td>
                  <td className="py-1.5 text-right text-slate-900">{formatBRL(item.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="space-y-1 border-t border-dashed border-slate-300 pt-3 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span>{formatBRL(sale.subtotal)}</span>
          </div>
          {Number(sale.discount) > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>Desconto</span>
              <span>-{formatBRL(sale.discount)}</span>
            </div>
          )}
          {sale.convenioRedemption && Number(sale.convenioDiscount) > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>
                Benefício Convênio {sale.convenioRedemption.convenio.name} —{" "}
                <span className="print:hidden">{sale.convenioRedemption.member.name}</span>
                <span className="hidden print:inline">
                  {printedCustomerLabel(
                    sale.convenioRedemption.member.name,
                    sale.convenioRedemption.member.customer?.eficazNumber
                  )}
                </span>
                {sale.convenioRedemption.reversedAt ? " (revertido)" : ""}
              </span>
              <span>-{formatBRL(sale.convenioDiscount)}</span>
            </div>
          )}
          {Number(sale.creditoEficazSurcharge) > 0 && (
            <div className="flex justify-between text-slate-600">
              <span>Acréscimo Crédito Eficaz</span>
              <span>+{formatBRL(sale.creditoEficazSurcharge)}</span>
            </div>
          )}
          <div className="receipt-total flex justify-between border-t border-slate-200 pt-1 text-base font-semibold text-slate-900">
            <span>Total</span>
            <span>{formatBRL(sale.total)}</span>
          </div>
          {storeCreditPaid > 0 && (
            <>
              <div className="flex justify-between text-slate-600">
                <span>Crédito de loja usado</span>
                <span>-{formatBRL(storeCreditPaid)}</span>
              </div>
              <div className="flex justify-between font-semibold text-slate-900">
                <span>Valor pago</span>
                <span>{formatBRL(Math.max(0, Number(sale.total) - storeCreditPaid))}</span>
              </div>
            </>
          )}
        </div>

        {sale.protecaoEficazOptedIn && (
          <div className="mt-3 rounded border border-dashed border-slate-400 p-2 text-center text-xs text-slate-700">
            <p className="font-semibold">🛡 Proteção Eficaz ativada</p>
            <p>
              Cadastre-se em {siteHost || "nossa loja online"}/conta e valide esta nota (venda
              #{sale.number}) em até 30 dias da compra pra garantir a troca da película.
            </p>
          </div>
        )}

        <div className="mt-3 space-y-1 border-t border-dashed border-slate-300 pt-3 text-xs text-slate-600">
          {otherPayments.map((payment) => (
            <div key={payment.id} className="flex justify-between">
              <span>{METHOD_LABELS[payment.method] ?? payment.method}</span>
              <span>{formatBRL(payment.amount)}</span>
            </div>
          ))}
          {sale.cashReceived !== null && (
            <>
              <div className="flex justify-between">
                <span>Recebido em dinheiro</span>
                <span>{formatBRL(sale.cashReceived)}</span>
              </div>
              <div className="flex justify-between font-medium text-slate-900">
                <span>Troco</span>
                <span>{formatBRL(sale.changeAmount)}</span>
              </div>
            </>
          )}
        </div>

        {sale.customer && (
          <div className="mt-3 space-y-0.5 border-t border-dashed border-slate-300 pt-3 text-xs text-slate-600">
            {/* Tela: dados completos pra equipe conferir. */}
            <div className="space-y-0.5 print:hidden">
              <p className="font-medium text-slate-900">{sale.customer.name}</p>
              {sale.customer.document && <p>CPF: {sale.customer.document}</p>}
              {(sale.customer.phone || sale.customer.whatsapp) && (
                <p>Contato: {sale.customer.phone || sale.customer.whatsapp}</p>
              )}
              {sale.customer.notes && <p>Obs.: {sale.customer.notes}</p>}
            </div>
            {/* Impressão: a nota fica com o cliente e pode ser perdida — só o mínimo. */}
            <div className="hidden space-y-0.5 print:block">
              <p className="font-medium text-slate-900">
                Cliente: {printedCustomerLabel(sale.customer.name, sale.customer.eficazNumber)}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
