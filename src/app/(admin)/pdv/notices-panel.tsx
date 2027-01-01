"use client";

import { useRef, useState, useTransition } from "react";
import { Megaphone } from "lucide-react";
import { IdentityCamera, type CameraStatus, type IdentityCameraHandle } from "@/components/admin/identity-camera";
import { PdvNoticeReply } from "@/components/admin/pdv-notice-reply";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PDV_NOTICE_MAX_LENGTH } from "@/lib/validations/pdv-notice";
import type { PdvNoticeView } from "@/modules/pdv-notices/pdv-notice-service";
import { useAutoRefresh } from "../dashboard/use-auto-refresh";
import type { ActiveEmployeeOption } from "../ponto/actions";
import { useActiveEmployees } from "../ponto/use-active-employees";
import { sendPdvNoticeAction } from "./notice-actions";

async function loadNotices(): Promise<PdvNoticeView[] | null> {
  // Sessão vencida redireciona para o login: melhor falhar que seguir o desvio.
  const response = await fetch("/api/pdv/avisos", { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error("Falha ao atualizar os avisos");
  return ((await response.json()) as { notices: PdvNoticeView[] }).notices;
}

/**
 * Avisos do PDV para o Administrador. Nunca pega o foco sozinho: a leitura do
 * código de barras continua caindo na busca de produto.
 */
export function PdvNoticesPanel({
  employees: initialEmployees,
  initialNotices,
}: {
  employees: ActiveEmployeeOption[];
  initialNotices: PdvNoticeView[];
}) {
  const { data: notices, offline, setData: setNotices } = useAutoRefresh(initialNotices, loadNotices);
  const { employees, refresh: refreshEmployees } = useActiveEmployees(initialEmployees);
  const cameraRef = useRef<IdentityCameraHandle>(null);
  const [camera, setCamera] = useState<CameraStatus>("opening");
  const [authorId, setAuthorId] = useState("");
  const [message, setMessage] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const send = () => {
    // Câmera com problema não impede o aviso: ele vai marcado como "sem foto".
    const photo = cameraRef.current?.capture() ?? null;
    if (!photo && camera !== "error") {
      setFeedback({ ok: false, text: "A câmera ainda não está pronta. Espere a sua imagem aparecer." });
      return;
    }
    startTransition(async () => {
      setFeedback(null);
      try {
        const result = await sendPdvNoticeAction({ authorId, message, photo });
        if ("error" in result) {
          setFeedback({ ok: false, text: result.error });
          return;
        }
        setNotices(result.notices);
        setMessage("");
        setAuthorId("");
        setFeedback({ ok: true, text: "Aviso enviado." });
      } catch {
        setFeedback({ ok: false, text: "Não foi possível enviar. Confira a internet e tente de novo." });
      }
    });
  };

  return (
    <Card className="mt-6 print:hidden">
      <CardTitle className="flex items-center gap-2 text-base">
        <Megaphone aria-hidden="true" className="h-5 w-5 text-brand" />
        Avisos
      </CardTitle>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-36 flex-1">
            <Label htmlFor="aviso-autor">Quem está mandando</Label>
            <Select
              id="aviso-autor"
              value={authorId}
              onFocus={refreshEmployees}
              disabled={isPending}
              onChange={(event) => setAuthorId(event.target.value)}
              className="min-h-11"
            >
              <option value="">Escolha seu nome</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </Select>
            {authorId && camera === "error" && (
              <p className="mt-2 text-sm text-text-secondary">
                Dá para enviar assim mesmo, mas o aviso vai marcado como “sem foto”.
              </p>
            )}
          </div>
          {authorId && (
            <div className={camera === "error" ? "w-full" : "w-32"}>
              <IdentityCamera
                ref={cameraRef}
                onStatus={setCamera}
                hint="Centralize o seu rosto ao enviar a mensagem."
              />
            </div>
          )}
          </div>
          <div>
            <Label htmlFor="aviso-texto">Aviso para o administrador</Label>
            <Textarea
              id="aviso-texto"
              rows={3}
              maxLength={PDV_NOTICE_MAX_LENGTH}
              value={message}
              disabled={isPending}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Ex.: acabou a bobina da impressora"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="brand"
              fullWidth={false}
              className="min-h-11 px-6"
              disabled={isPending || !authorId || camera === "opening" || message.trim().length < 3}
            >
              {isPending ? "Enviando..." : "Enviar aviso"}
            </Button>
            <p role="status" className={feedback?.ok ? "text-sm text-success" : "text-sm text-danger"}>
              {feedback?.text}
            </p>
          </div>
        </form>

        <div>
          <p className="mb-2 text-sm font-semibold text-foreground">Últimos avisos e respostas</p>
          {offline && (
            <p className="mb-2 text-xs font-semibold text-warning">Sem conexão. Novas respostas podem demorar a aparecer.</p>
          )}
          {notices.length === 0 ? (
            <p className="text-sm text-text-secondary">Nenhum aviso enviado ainda.</p>
          ) : (
            <ul className="divide-y divide-border">
              {notices.map((notice) => (
                <li key={notice.id} className="py-2 first:pt-0">
                  <p className="whitespace-pre-wrap break-words text-sm text-foreground">{notice.message}</p>
                  <p className="text-xs text-text-secondary">
                    {notice.authorName} · {notice.createdAt} ·{" "}
                    <span className={notice.read ? "font-semibold text-success" : undefined}>
                      {notice.reply ? "Respondido" : notice.read ? "Visto" : "Ainda não visto"}
                    </span>
                  </p>
                  {notice.reply && <PdvNoticeReply reply={notice.reply} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
