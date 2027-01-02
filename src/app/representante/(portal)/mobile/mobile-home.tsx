import Link from "next/link";
import { Backpack, ShoppingCart, TriangleAlert } from "lucide-react";
import { getBackpack } from "@/modules/br-mobile/mobile-service";
import { listShipments } from "@/modules/br-mobile/shipment-service";
import { BackpackGrid } from "./backpack-grid";
import { ShipmentCard } from "./shipment-card";

/** Primeira tela do motoboy: o que chegou para confirmar e a mochila. Ganhos só no Painel, com PIN. */
export async function MobileHome({ tenantId, resellerId, name }: { tenantId: string; resellerId: string; name: string }) {
  const [open, backpack] = await Promise.all([
    listShipments(tenantId, resellerId, { status: ["PENDING", "PROBLEM"], take: 10 }),
    getBackpack(tenantId, resellerId),
  ]);
  const pending = open.filter((s) => s.status === "PENDING");
  const problems = open.filter((s) => s.status === "PROBLEM");
  const units = backpack.reduce((acc, i) => acc + i.quantity, 0);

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
        {backpack.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface p-5 text-text-secondary">Sua mochila está vazia.</p>
        ) : (
          <BackpackGrid items={backpack.map(({ productId, name, imageUrl, quantity, price }) => ({ id: productId, name, imageUrl, quantity, price }))} />
        )}
      </section>
    </div>
  );
}
