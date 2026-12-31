import Link from "next/link";
import { Backpack, ShoppingCart, TriangleAlert } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { getMobileEarnings } from "@/modules/br-mobile/mobile-sales-service";
import { getBackpack } from "@/modules/br-mobile/mobile-service";
import { listShipments } from "@/modules/br-mobile/shipment-service";
import { ShipmentCard } from "./shipment-card";

const salesText = (count: number) => (count === 0 ? "Nenhuma venda ainda" : count === 1 ? "1 venda" : `${count} vendas`);

/** Primeira tela do motoboy: o que chegou para confirmar, os ganhos e a mochila. */
export async function MobileHome({ tenantId, resellerId, name }: { tenantId: string; resellerId: string; name: string }) {
  const [open, backpack, earnings] = await Promise.all([
    listShipments(tenantId, resellerId, { status: ["PENDING", "PROBLEM"], take: 10 }),
    getBackpack(tenantId, resellerId),
    getMobileEarnings(tenantId, resellerId),
  ]);
  const pending = open.filter((s) => s.status === "PENDING");
  const problems = open.filter((s) => s.status === "PROBLEM");
  const units = backpack.reduce((acc, i) => acc + i.quantity, 0);
  const possibleGain = backpack.reduce((acc, i) => acc + i.quantity * i.gain, 0);

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Olá, {name.trim().split(" ")[0]}!</h1>

      {pending.map((s) => (
        <ShipmentCard
          key={s.id}
          id={s.id}
          units={s.units}
          items={s.items.map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity }))}
        />
      ))}
      {problems.map((s) => (
        <section key={s.id} className="flex gap-3 rounded-2xl border border-warning/60 bg-warning/10 p-4">
          <TriangleAlert aria-hidden="true" className="h-6 w-6 shrink-0 text-warning" />
          <div>
            <h2 className="font-bold">A loja já foi avisada</h2>
            <p className="text-sm">Você escreveu: {s.problemNote}</p>
            <p className="mt-1 text-sm text-text-secondary">Essas {s.units} un. não contam na sua mochila.</p>
          </div>
        </section>
      ))}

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

      {units > 0 && (
        <Link
          href="/representante/mobile/vender"
          className="flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl bg-brand px-4 text-xl font-bold text-brand-contrast hover:bg-brand-hover"
        >
          <ShoppingCart aria-hidden="true" className="h-7 w-7" />
          Nova venda
        </Link>
      )}

      <section>
        <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
          <Backpack aria-hidden="true" className="h-6 w-6 text-brand" />
          Minha mochila ({units} un.)
        </h2>
        {units > 0 && (
          <p className="mb-3 text-sm">
            Se vender tudo, você ganha <strong className="text-brand">{formatBRL(possibleGain)}</strong>.
          </p>
        )}
        {backpack.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface p-5 text-text-secondary">Sua mochila está vazia.</p>
        ) : (
          <ul className="space-y-3">
            {backpack.map((i) => (
              <li key={i.productId} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3">
                {i.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
                  <img src={i.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl bg-white object-contain" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold leading-tight">{i.name}</p>
                  <p className="text-sm">Vende por {formatBRL(i.price)}</p>
                  <p className="text-sm font-bold text-brand">Você ganha {formatBRL(i.gain)}</p>
                </div>
                <p className="shrink-0 text-center">
                  <span className="block text-2xl font-black tabular-nums">{i.quantity}</span>
                  <span className="text-xs text-text-secondary">un.</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
