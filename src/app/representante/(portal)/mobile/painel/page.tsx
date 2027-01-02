import Link from "next/link";
import { ChevronRight, Lock, Wallet } from "lucide-react";
import { formatBRL, formatDateTime } from "@/lib/format";
import { getMobileEarnings } from "@/modules/br-mobile/mobile-sales-service";
import { getBackpack } from "@/modules/br-mobile/mobile-service";
import { listResellerSales } from "@/modules/reseller-portal/pdv-service";
import { lockAdminAction } from "../../../actions";
import { PinGate } from "../../admin/pin-gate";
import { BackpackGrid } from "../backpack-grid";
import { mobilePanelSession } from "../session";

const salesText = (count: number) => (count === 0 ? "Nenhuma venda ainda" : count === 1 ? "1 venda" : `${count} vendas`);

/** Parte reservada do motoboy: tudo que mostra quanto ele ganha fica aqui, atrás do PIN. */
export default async function MobilePanelPage() {
  const { session, hasPin } = await mobilePanelSession();
  if (!session) return <PinGate hasPin={hasPin} mobile />;
  const { tenantId, resellerId } = session;

  const [earnings, backpack, sales] = await Promise.all([
    getMobileEarnings(tenantId, resellerId),
    getBackpack(tenantId, resellerId),
    listResellerSales(tenantId, resellerId, 10),
  ]);
  const possibleGain = backpack.reduce((acc, i) => acc + i.quantity * i.gain, 0);
  const done = sales.filter((s) => s.status !== "CANCELED");

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Meu painel</h1>
        <form action={lockAdminAction}>
          <button
            type="submit"
            className="flex min-h-12 items-center gap-2 rounded-xl border border-border px-4 font-semibold hover:bg-surface-hover"
          >
            <Lock aria-hidden="true" className="h-5 w-5" />
            Trancar
          </button>
        </form>
      </div>

      <section className="rounded-2xl border border-brand/60 bg-brand/10 p-5">
        <h2 className="text-base">Você ganhou hoje</h2>
        <p className="text-4xl font-black tabular-nums text-brand">{formatBRL(earnings.today.gain)}</p>
        <p className="text-sm text-text-secondary">{salesText(earnings.today.sales)}</p>
        <div className="mt-3 border-t border-brand/30 pt-3">
          <h2 className="text-base">Você ganhou neste mês</h2>
          <p className="text-2xl font-black tabular-nums">{formatBRL(earnings.month.gain)}</p>
          <p className="text-sm text-text-secondary">{salesText(earnings.month.sales)}</p>
        </div>
      </section>

      <Link
        href="/representante/mobile/fechamento"
        className="flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-surface px-4 text-lg font-bold hover:bg-surface-hover"
      >
        <Wallet aria-hidden="true" className="h-7 w-7 shrink-0 text-brand" />
        <span className="flex-1">Fechamento e acerto com a loja</span>
        <ChevronRight aria-hidden="true" className="h-6 w-6 shrink-0 text-text-secondary" />
      </Link>

      {done.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-bold">Ganho nas últimas vendas</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface px-4">
            {done.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block text-sm text-text-secondary">
                    {formatDateTime(s.createdAt)} · nº {s.number}
                  </span>
                  <span className="block font-semibold leading-tight">{s.items}</span>
                </span>
                <span className="shrink-0 text-lg font-bold tabular-nums text-brand">{formatBRL(s.gain)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {backpack.length > 0 && (
        <section>
          <h2 className="text-lg font-bold">Quanto você ganha em cada produto</h2>
          <p className="mb-3 text-sm">
            Se vender tudo, você ganha <strong className="text-brand">{formatBRL(possibleGain)}</strong>.
          </p>
          <BackpackGrid
            items={backpack.map(({ productId, name, imageUrl, quantity, price, gain }) => ({
              id: productId,
              name,
              imageUrl,
              quantity,
              price,
              gain,
            }))}
          />
        </section>
      )}
    </div>
  );
}
