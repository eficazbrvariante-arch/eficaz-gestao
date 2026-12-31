"use client";

import { useRef, useState } from "react";
import { upload, uploadPresigned } from "@vercel/blob/client";
import { Button } from "@/components/ui/button";
import { compressImage } from "@/lib/image-compress";

/**
 * Teto do envio inteiro. O SDK do Blob trata qualquer resposta sem CORS
 * (inclusive erro de configuração do store) como falha de rede e retenta
 * com espera crescente por vários minutos — sem esse corte, o botão ficava
 * em "Enviando..." como se estivesse travado. Folgado o bastante pra uma
 * foto de 5MB em dados móveis lentos.
 */
const UPLOAD_TIMEOUT_MS = 90_000;

export function ImageUploadField({
  value,
  onChange,
  disabled,
  uploadUrl = "/api/produtos/upload",
  clientPayload,
  maxSizeBytes = 5 * 1024 * 1024,
  access = "public",
  alt = "Pré-visualização da imagem do produto",
}: {
  value?: string;
  onChange: (url: string) => void;
  disabled?: boolean;
  /** Endpoint de upload — outro além do padrão (ex.: cadastro público de Convênios, sem sessão). */
  uploadUrl?: string;
  /** Repassado ao endpoint de upload como `clientPayload` (ver `/api/convenios/upload`). */
  clientPayload?: string;
  /**
   * `'private'` pra documento sensível sem URL pública (ver Crédito Eficaz)
   * — `onChange` recebe o pathname (não dá pra exibir via `<img src>` sem
   * passar por uma rota autenticada, então o preview fica só local/genérico
   * depois do envio). Default `'public'` preserva todo chamador existente.
   */
  access?: "public" | "private";
  alt?: string;
  /**
   * Precisa bater com o `maximumSizeInBytes` real da rota de upload (ver
   * arquivo de rota correspondente) — checado aqui ANTES de tentar enviar,
   * pra recusar na hora com mensagem clara. Sem isso, foto de celular real
   * (frequentemente 6-15MB) estourava o limite do servidor sem avisar nada:
   * o botão só ficava em "Enviando..." indefinidamente numa conexão de
   * dados móvel, parecendo travado.
   */
  maxSizeBytes?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | undefined>(value);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string>();

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(undefined);

    const objectUrl = URL.createObjectURL(file);
    setPreview(objectUrl);
    setIsUploading(true);
    try {
      // Comprime antes de subir: foto crua de celular passa de 2MB e enche a
      // cota do Blob à toa (ver `lib/image-compress`). Nunca lança — sem
      // conseguir comprimir, devolve o arquivo original e o envio segue igual.
      const { file: toUpload } = await compressImage(file);

      // A checagem de tamanho vem DEPOIS de comprimir de propósito: antes,
      // uma foto de celular de 8MB era recusada de cara, mesmo sendo daquelas
      // que a compressão resolve com folga. Agora só recusa o que continua
      // grande demais de verdade.
      if (toUpload.size > maxSizeBytes) {
        setError(
          `Foto muito grande (${(toUpload.size / 1024 / 1024).toFixed(1)}MB) — o limite é ${(maxSizeBytes / 1024 / 1024).toFixed(0)}MB. Tente uma foto com menos qualidade/resolução.`
        );
        setPreview(value);
        URL.revokeObjectURL(objectUrl);
        if (inputRef.current) inputRef.current.value = "";
        return;
      }

      // Store privado autentica por OIDC (sem read-write token), então só
      // aceita o fluxo pré-assinado — ver rota `credito-eficaz/upload`.
      const uploadFn = access === "private" ? uploadPresigned : upload;
      const blob = await uploadFn(toUpload.name, toUpload, {
        access,
        handleUploadUrl: uploadUrl,
        contentType: toUpload.type,
        clientPayload,
        abortSignal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
      if (access === "private") {
        // Blob privado não carrega via <img src> sem passar por uma rota
        // autenticada — mantém só o preview local (object URL) já mostrado
        // acima, não tenta trocar pela URL remota.
        onChange(blob.pathname);
      } else {
        onChange(blob.url);
        setPreview(blob.url);
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      setError("Não foi possível enviar a imagem. Tente novamente.");
      setPreview(value);
      URL.revokeObjectURL(objectUrl);
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = () => {
    setPreview(undefined);
    onChange("");
    if (inputRef.current) inputRef.current.value = "";
  };

  return (
    <div>
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
        <img
          src={preview}
          alt={alt}
          className="mb-3 h-32 w-32 rounded-md border border-slate-200 object-cover"
        />
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        disabled={disabled || isUploading}
        onChange={(e) => handleFileChange(e.target.files?.[0])}
      />

      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          fullWidth={false}
          disabled={disabled || isUploading}
          onClick={() => inputRef.current?.click()}
        >
          {isUploading ? "Enviando..." : preview ? "Trocar imagem" : "Selecionar imagem"}
        </Button>
        {preview && (
          <Button
            type="button"
            variant="ghost"
            fullWidth={false}
            disabled={disabled || isUploading}
            onClick={handleRemove}
          >
            Remover
          </Button>
        )}
      </div>

      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
