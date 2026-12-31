import { requireUser } from "@/lib/session";
import { PageHeader } from "@/components/ui/page-header";
import { getPatrimony } from "@/modules/finance/patrimony";
import { PatrimonyView } from "../patrimony-view";
import { BackLink } from "../section-ui";
import { NoDisplayPermission } from "../no-permission";

export default async function PatrimonioExpositoresPage() {
  const user = await requireUser();
  // Mostra custo e dívida de todos: só o Administrador.
  if (user.role !== "ADMIN") return <NoDisplayPermission />;
  return (
    <div className="space-y-4">
      <PageHeader title="Patrimônio nos expositores" description="O que é da Eficaz BR e está com cada representante." actions={<BackLink href="/expositores" />} />
      <PatrimonyView data={await getPatrimony(user.tenantId, "DISPLAY")} basePath="/expositores/revendedores" />
    </div>
  );
}
