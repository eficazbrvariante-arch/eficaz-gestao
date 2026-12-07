import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { canManageDisplays } from "@/lib/permissions";

/**
 * Fotos das ocorrências da conferência do expositor (extravio, furto, dano).
 * Só quem gerencia expositores envia.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const user = await requireUser();
  if (!canManageDisplays(user.role)) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }
  const body = (await request.json()) as HandleUploadBody;

  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ["image/jpeg", "image/png", "image/webp"],
        maximumSizeInBytes: 10 * 1024 * 1024,
        addRandomSuffix: true,
      }),
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Falha no upload" },
      { status: 400 }
    );
  }
}
