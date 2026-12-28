import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { canReviewPdvNotices } from "@/lib/permissions";
import { identityPhotoResponse } from "@/lib/identity-photo";

/** Foto de quem mandou o aviso do PDV: dado sensível, só o Administrador vê. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!canReviewPdvNotices(user.role)) return new Response("Sem permissão.", { status: 403 });
  const { id } = await params;
  const row = await prisma.pdvNoticePhoto.findFirst({ where: { noticeId: id, notice: { tenantId: user.tenantId } } });
  return identityPhotoResponse(row?.photo);
}
