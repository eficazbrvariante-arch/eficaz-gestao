import { prisma } from "@/lib/prisma";
import { getBackpack } from "@/modules/br-mobile/mobile-service";
import { requireMobileSession } from "../session";
import { SellScreen } from "./sell-screen";

export default async function MobileSellPage() {
  const { tenantId, resellerId } = await requireMobileSession();
  const [backpack, reseller] = await Promise.all([
    getBackpack(tenantId, resellerId),
    prisma.reseller.findUniqueOrThrow({ where: { id: resellerId }, select: { mobilePayments: true } }),
  ]);
  return (
    <SellScreen
      payments={reseller.mobilePayments}
      // Sem ganho nem repasse: o cliente costuma estar olhando esta tela.
      products={backpack.map(({ productId, name, imageUrl, quantity, price }) => ({ productId, name, imageUrl, stock: quantity, price }))}
    />
  );
}
