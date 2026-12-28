"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";

export type IdentityCameraHandle = {
  /** Tira a foto agora. `null` = a câmera não está pronta. */
  capture: () => string | null;
};
export type CameraStatus = "opening" | "ready" | "error";

/** Foto pequena de propósito (~10 KB): só precisa dar para reconhecer a pessoa. */
const PHOTO_SIZE = 320;
const PHOTO_QUALITY = 0.5;
const OPENING_TIMEOUT_MS = 15_000;

const ERRORS: Record<string, string> = {
  NotAllowedError:
    "A câmera está bloqueada. Toque no cadeado ao lado do endereço do site, permita a câmera e tente de novo.",
  NotFoundError: "Nenhuma câmera encontrada neste aparelho.",
  NotReadableError: "A câmera está sendo usada por outro programa. Feche o outro programa e tente de novo.",
};

/**
 * Câmera ligada e à vista, sem botão de foto: quem usa chama `capture()` na hora
 * de salvar ou enviar. Desliga sozinha ao sair da tela.
 */
export function IdentityCamera({
  ref,
  onStatus,
  hint,
}: {
  ref: Ref<IdentityCameraHandle>;
  onStatus: (status: CameraStatus) => void;
  hint: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<CameraStatus>("opening");
  const [attempt, setAttempt] = useState(0);

  const changeStatus = useCallback(
    (value: CameraStatus) => {
      setStatus(value);
      onStatus(value);
    },
    [onStatus]
  );

  useEffect(() => {
    let stream: MediaStream | undefined;
    let closed = false;
    const fail = (name: string) => {
      if (closed) return;
      changeStatus("error");
      setError(ERRORS[name] ?? "Não foi possível abrir a câmera. Tente de novo.");
    };
    const timeout = setTimeout(() => fail("timeout"), OPENING_TIMEOUT_MS);
    Promise.resolve()
      .then(() => {
        if (!closed) changeStatus("opening");
        return navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 } },
          audio: false,
        });
      })
      .then((opened) => {
        stream = opened;
        // Saiu da tela antes de a câmera abrir: desliga na hora.
        if (closed) return opened.getTracks().forEach((track) => track.stop());
        opened.getVideoTracks()[0]?.addEventListener("ended", () => fail("ended"));
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = opened;
        return video.play().then(() => {
          clearTimeout(timeout);
          if (closed) return;
          setError(undefined);
          changeStatus("ready");
        });
      })
      .catch((err: unknown) => {
        clearTimeout(timeout);
        fail(err instanceof DOMException ? err.name : "");
      });
    return () => {
      closed = true;
      clearTimeout(timeout);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt, changeStatus]);

  useImperativeHandle(ref, () => ({
    capture() {
      const video = videoRef.current;
      if (!video || status !== "ready" || video.readyState < 2 || video.videoWidth === 0) return null;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = PHOTO_SIZE;
      const context = canvas.getContext("2d");
      if (!context) return null;
      // O mesmo quadrado do centro que a pessoa vê.
      const side = Math.min(video.videoWidth, video.videoHeight);
      const left = (video.videoWidth - side) / 2;
      const top = (video.videoHeight - side) / 2;
      context.drawImage(video, left, top, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
      return canvas.toDataURL("image/jpeg", PHOTO_QUALITY);
    },
  }));

  return (
    <div>
      <div className={error ? "hidden" : "relative aspect-square w-full overflow-hidden rounded-lg bg-slate-900"}>
        <video
          ref={videoRef}
          playsInline
          muted
          aria-label="Imagem da câmera"
          className="h-full w-full scale-x-[-1] object-cover"
        />
        {status === "opening" && (
          <p className="absolute inset-0 grid place-items-center p-2 text-center text-xs text-white">Abrindo câmera...</p>
        )}
      </div>
      {error ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-danger">{error}</p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setError(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            Tentar de novo
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-text-secondary">{hint}</p>
      )}
    </div>
  );
}
