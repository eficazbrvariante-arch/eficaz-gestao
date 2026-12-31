import { Store } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { suggestNextDisplayCode } from "@/modules/displays/display-service";
import { NoDisplayPermission } from "../no-permission";
import { DisplayForm } from "../display-form";
import { BackLink } from "../section-ui";
import { SectionTitle } from "../../dashboard/dashboard-ui";

export default async function NovoExpositorPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const [code, resellers] = await Promise.all([
    suggestNextDisplayCode(user.tenantId),
    prisma.reseller.findMany({
      where: { tenantId: user.tenantId, channel: "DISPLAY", status: { not: "INACTIVE" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Novo expositor"
        description="Cada expositor físico ganha um código — escreva ou cole a etiqueta com ele na grade."
        actions={<BackLink />}
      />
      <Card className="max-w-3xl">
        <SectionTitle icon={Store}>Dados do expositor</SectionTitle>
        <DisplayForm defaultValues={{ code }} resellers={resellers} showCost={canViewProductCost(user.role)} />
      </Card>
    </div>
  );
}
