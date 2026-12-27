import { User } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { NoDisplayPermission } from "../../no-permission";
import { ResellerForm } from "../../reseller-form";
import { BackLink } from "../../section-ui";
import { SectionTitle } from "../../../dashboard/dashboard-ui";

export default async function NovoRevendedorPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Novo revendedor"
        description="Cadastre mesmo quem ainda é só um possível parceiro — o funil mostra em que pé está cada um. Depois de salvar, a ficha abre com o quadro “Portal do Representante”, onde você cria o usuário e a senha."
        actions={<BackLink href="/expositores/revendedores" />}
      />
      <Card className="max-w-3xl">
        <SectionTitle icon={User}>Dados do revendedor</SectionTitle>
        <ResellerForm />
      </Card>
    </div>
  );
}
