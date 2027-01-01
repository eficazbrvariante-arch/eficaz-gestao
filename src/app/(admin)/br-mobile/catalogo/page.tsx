import { Tag } from "lucide-react";
import { requireUser } from "@/lib/session";
import { canEditBrMobile } from "@/lib/permissions";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { listCatalogCategories } from "@/modules/br-mobile/mobile-service";
import { SectionTitle } from "../../dashboard/dashboard-ui";
import { BackLink } from "../../expositores/section-ui";
import { NoBrMobilePermission } from "../ui";
import { CatalogForm } from "./catalog-form";

export default async function CatalogoPage() {
  const user = await requireUser();
  if (!canEditBrMobile(user.role)) return <NoBrMobilePermission />;
  const categories = await listCatalogCategories(user.tenantId);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Catálogo do BR Mobile"
        description="Marque as categorias que os motoboys podem pedir na Reposição. No envio, a loja escolhe qualquer produto."
        actions={<BackLink href="/br-mobile" />}
      />
      <Card className="max-w-3xl">
        <SectionTitle icon={Tag}>Categorias</SectionTitle>
        <CatalogForm categories={categories} />
      </Card>
    </div>
  );
}
