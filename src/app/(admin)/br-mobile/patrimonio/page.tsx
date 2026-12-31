import { requireUser } from "@/lib/session";
import { PageHeader } from "@/components/ui/page-header";
import { getPatrimony } from "@/modules/finance/patrimony";
import { PatrimonyView } from "../../expositores/patrimony-view";
import { BackLink } from "../../expositores/section-ui";
import { NoBrMobilePermission } from "../ui";

export default async function PatrimonioMotoboysPage() {
  const user = await requireUser();
  // Mostra custo e dívida de todos: só o Administrador.
  if (user.role !== "ADMIN") return <NoBrMobilePermission />;
  return (
    <div className="space-y-4">
      <PageHeader title="Patrimônio com os motoboys" description="O que é da Eficaz BR e está com cada motoboy." actions={<BackLink href="/br-mobile" />} />
      <PatrimonyView data={await getPatrimony(user.tenantId, "MOBILE")} basePath="/br-mobile" />
    </div>
  );
}
