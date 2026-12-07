import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canManageDisplays, canViewProductCost } from "@/lib/permissions";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { suggestNextDisplayCode } from "@/modules/displays/display-service";
import { NoDisplayPermission } from "../no-permission";
import { DisplayForm } from "../display-form";

export default async function NovoExpositorPage() {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) return <NoDisplayPermission />;

  const [code, resellers] = await Promise.all([
    suggestNextDisplayCode(user.tenantId),
    prisma.reseller.findMany({
      where: { tenantId: user.tenantId, status: { not: "INACTIVE" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="Novo expositor"
        description="Cada expositor físico ganha um código — escreva ou cole a etiqueta com ele na grade."
      />
      <Card className="max-w-3xl">
        <DisplayForm defaultValues={{ code }} resellers={resellers} showCost={canViewProductCost(user.role)} />
      </Card>
    </div>
  );
}
