import { User } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canEditBrMobile } from "@/lib/permissions";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SectionTitle } from "../../dashboard/dashboard-ui";
import { BackLink } from "../../expositores/section-ui";
import { PersonForm } from "../person-form";
import { NoBrMobilePermission } from "../ui";

export default async function NovoMotoboyPage() {
  const user = await requireUser();
  if (!canEditBrMobile(user.role)) return <NoBrMobilePermission />;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Novo motoboy"
        description="Ao salvar, o sistema cria o código e a mochila dele. Depois você cria o usuário e a senha."
        actions={<BackLink href="/br-mobile" />}
      />
      <Card className="max-w-3xl">
        <SectionTitle icon={User}>Dados do motoboy</SectionTitle>
        <PersonForm />
      </Card>
    </div>
  );
}
