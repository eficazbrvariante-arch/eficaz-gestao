"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buildWhatsappLink } from "@/lib/whatsapp";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { setPortalAccessAction } from "./actions";
import { useEditPanel } from "./edit-panel";

/** Senha inicial legível (sem 0/O, 1/l), para mandar por WhatsApp. */
function generatePassword() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export function PortalAccessForm({
  resellerId,
  resellerName,
  phone,
  loginUrl,
  current,
  welcome = "Olá! Seu acesso ao Portal do Representante Eficaz BR está liberado.",
  closing = "Lá você vê o expositor, os preços combinados, os acertos e pode pedir reposição.",
}: {
  resellerId: string;
  resellerName: string;
  phone: string | null;
  loginUrl: string;
  current: { username: string | null; enabled: boolean; hasPassword: boolean; lastLoginAt: string | null };
  /** Primeira e última linha da mensagem de WhatsApp (o BR Mobile usa as dele). */
  welcome?: string;
  closing?: string;
}) {
  const router = useRouter();
  const panelSaved = useEditPanel();
  const [username, setUsername] = useState(current.username ?? "");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(current.hasPassword ? current.enabled : true);
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [sharedPassword, setSharedPassword] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit() {
    setFeedback({});
    startTransition(async () => {
      const result = await setPortalAccessAction(resellerId, { username, password, enabled });
      setFeedback(result);
      if (result.success) {
        setSharedPassword(password || null);
        setPassword("");
        // Continua aberto: a senha nova só aparece agora, para enviar no WhatsApp.
        panelSaved?.({ keepOpen: true });
        router.refresh();
      }
    });
  }

  const message = [
    welcome,
    `Acesse: ${loginUrl}`,
    `Usuário: ${username}`,
    sharedPassword ? `Senha: ${sharedPassword}` : null,
    closing,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />

      <div className="mb-3">
        <Label htmlFor="portal-username">Usuário</Label>
        <Input
          id="portal-username"
          placeholder="ex.: mercadobompreco"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="off"
        />
        <p className="mt-1 text-xs text-text-secondary">Letras minúsculas, números ou _ (3 a 20).</p>
      </div>

      <div className="mb-3">
        <Label htmlFor="portal-password">{current.hasPassword ? "Nova senha (deixe vazio para manter)" : "Senha"}</Label>
        <div className="flex gap-2">
          <Input
            id="portal-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          <Button type="button" variant="secondary" fullWidth={false} onClick={() => setPassword(generatePassword())}>
            Gerar
          </Button>
        </div>
        <p className="mt-1 text-xs text-text-secondary">Mínimo de 8 caracteres. Trocar a senha desconecta o representante.</p>
      </div>

      <label className="mb-4 flex items-center gap-2 text-sm text-text-secondary">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        Acesso liberado
      </label>

      <Button type="button" variant="brand" fullWidth={false} onClick={submit} disabled={isPending || !username}>
        {isPending ? "Salvando..." : current.hasPassword ? "Salvar acesso" : "Liberar acesso"}
      </Button>

      {current.hasPassword && (
        <p className="mt-3 text-xs text-text-secondary">
          {current.enabled ? "Acesso ativo" : "Acesso bloqueado"}
          {current.lastLoginAt ? ` · último acesso ${current.lastLoginAt}` : " · ainda não entrou"}
        </p>
      )}

      {current.hasPassword && current.enabled && (
        <div className="mt-4 rounded-lg bg-surface-hover p-3 text-sm">
          <p className="mb-2 text-text-secondary">
            Link de acesso: <span className="font-medium text-foreground">{loginUrl}</span>
          </p>
          {phone ? (
            <a
              href={buildWhatsappLink(phone, message)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-brand hover:underline"
            >
              Enviar acesso para {resellerName} no WhatsApp{sharedPassword ? " (com a senha nova)" : ""}
            </a>
          ) : (
            <p className="text-xs text-text-secondary">Cadastre o WhatsApp do revendedor para enviar o acesso por lá.</p>
          )}
        </div>
      )}
    </div>
  );
}
