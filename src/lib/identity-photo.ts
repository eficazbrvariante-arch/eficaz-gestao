import { z } from "zod";

/**
 * Foto de quem está na frente do aparelho (edição de venda e avisos do PDV).
 * Vai junto com o formulário e fica no banco, não no Blob: é pequena (~10 KB) e
 * só o Administrador pode ver.
 */
export const identityPhotoSchema = z.string().max(140_000, "A foto ficou grande demais.").nullable();

/** Lê o `data:image/jpeg;base64,…` da câmera. `null` = não é um JPEG válido. */
export function decodeIdentityPhoto(dataUrl: string) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const bytes = new Uint8Array(Buffer.from(match[1], "base64"));
  return bytes.length > 500 && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
}

export function identityPhotoResponse(photo: Uint8Array<ArrayBuffer> | null | undefined) {
  if (!photo) return new Response("Foto não encontrada.", { status: 404 });
  return new Response(photo, {
    headers: {
      "Content-Type": "image/jpeg",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=86400, immutable",
    },
  });
}
