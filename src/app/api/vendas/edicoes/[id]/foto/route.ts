import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { identityPhotoResponse } from "@/lib/identity-photo";

/** Foto de quem editou a venda: dado sensível, só o Administrador vê. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (user.role !== "ADMIN") return new Response("Sem permissão.", { status: 403 });
  const { id } = await params;
  const edit = await prisma.saleEdit.findFirst({ where: { id, tenantId: user.tenantId }, select: { photo: true } });
  return identityPhotoResponse(edit?.photo);
}
