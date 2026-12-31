import { formatDateTime } from "@/lib/format";
import { getBackpack, listRestockProducts } from "@/modules/br-mobile/mobile-service";
import { listMobileRestocks } from "@/modules/br-mobile/mobile-sales-service";
import { cancelRestockAction } from "../actions";
import { ConfirmButton } from "../confirm-button";
import { requireMobileSession } from "../session";
import { RestockForm } from "./restock-form";

const STATUS = { OPEN: "Aguardando a loja", PARTIAL: "Aguardando a loja", DONE: "Atendido", CANCELED: "Cancelado" } as const;

export default async function MobileRestockPage() {
  const { tenantId, resellerId } = await requireMobileSession();
  const [products, backpack, requests] = await Promise.all([
    listRestockProducts(tenantId),
    getBackpack(tenantId, resellerId),
    listMobileRestocks(tenantId, resellerId),
  ]);
  const open = requests.find((r) => r.status === "OPEN" || r.status === "PARTIAL");
  const past = requests.filter((r) => r !== open);
  const mine = new Map(backpack.map((i) => [i.productId, i.quantity]));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Pedir reposição</h1>
      {open ? (
        <section className="space-y-4 rounded-2xl border-2 border-brand bg-surface p-5">
          <div>
            <h2 className="text-lg font-bold">Seu pedido está com a loja</h2>
            <p className="text-sm text-text-secondary">Enviado em {formatDateTime(open.createdAt)}</p>
          </div>
          <RequestItems items={open.items} />
          {open.notes && <p>Você escreveu: {open.notes}</p>}
          <ConfirmButton
            label="Cancelar pedido"
            question="Cancelar este pedido? Depois você pode fazer outro."
            confirmLabel="Sim, cancelar o pedido"
            action={cancelRestockAction.bind(null, open.id)}
          />
        </section>
      ) : (
        <RestockForm products={products.map((p) => ({ ...p, mine: mine.get(p.id) ?? 0 }))} />
      )}
      {past.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-bold">Pedidos anteriores</h2>
          <ul className="space-y-3">
            {past.map((r) => (
              <li key={r.id} className="rounded-2xl border border-border bg-surface p-4">
                <p className="mb-1 text-sm text-text-secondary">
                  {formatDateTime(r.createdAt)} · <strong className="text-foreground">{STATUS[r.status]}</strong>
                </p>
                <RequestItems items={r.items} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function RequestItems({ items }: { items: { productId: string; name: string; quantity: number }[] }) {
  return (
    <ul className="space-y-1">
      {items.map((i) => (
        <li key={i.productId}>
          <strong>{i.quantity}x</strong> {i.name}
        </li>
      ))}
    </ul>
  );
}
