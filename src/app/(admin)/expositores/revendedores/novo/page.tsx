import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { NoDisplayPermission } from "../../no-permission";
import { ResellerForm } from "../../reseller-form";

export default async function NovoRevendedorPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  return (
    <div>
      <PageHeader
        title="Novo revendedor"
        description="Cadastre mesmo quem ainda é só um possível parceiro — o funil mostra em que pé está cada um. Depois de salvar, a ficha do revendedor abre com o card “Portal do Representante”, onde você cria o usuário e a senha."
      />
      <Card className="max-w-3xl">
        <ResellerForm />
      </Card>
    </div>
  );
}
