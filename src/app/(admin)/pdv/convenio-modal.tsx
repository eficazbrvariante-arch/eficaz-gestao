"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormBanner } from "@/components/ui/form-banner";
import { formatBRL } from "@/lib/format";
import {
  searchConvenioMembersAction,
  validateConvenioCredentialAction,
  validateConvenioMemberByIdAction,
} from "./actions";
import type { ConvenioMemberSearchResult } from "@/modules/convenios/convenio-redemption-service";
import type { ConvenioCredential } from "@/modules/convenios/convenio-redemption-service";

const MEMBER_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Ativo",
  PENDING: "Aguardando aprovação",
  SUSPENDED: "Suspenso",
  BLOCKED: "Bloqueado",
  CANCELLED: "Cancelado",
};

/** Código de 6 dígitos, link ou token do QR — o resto é busca por nome/CPF. */
function looksLikeCredential(input: string) {
  const v = input.trim();
  return /^\d{6}$/.test(v) || v.includes("/c/") || (/^[A-Za-z0-9_-]{20,}$/.test(v) && /[A-Za-z]/.test(v));
}
/**
 * Escaneia (leitor físico já usado pro código de barras) ou digita o código
 * do QR do convênio, valida no servidor e — antes de aplicar o benefício —
 * mostra a foto e o nome pro vendedor confirmar visualmente que é essa
 * mesma pessoa (a credencial só prova posse do QR, não identidade).
 */
export function ConvenioModal({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (credential: ConvenioCredential) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [resolved, setResolved] = useState<ConvenioCredential | null>(null);
  const [results, setResults] = useState<ConvenioMemberSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    // Reseta e foca dentro do timeout (nunca sincronamente no corpo do
    // efeito) — o leitor físico digita no campo focado e aperta Enter
    // sozinho, então o foco precisa estar pronto assim que o modal abre.
    const timeout = window.setTimeout(() => {
      setCode("");
      setError(undefined);
      setResolved(null);
      setResults([]);
      inputRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timeout);
  }, [open]);

  // Busca por nome/CPF enquanto digita (o código de 6 dígitos e o QR seguem
  // pelo "Validar", como antes). Pequena espera para não consultar a cada tecla.
  useEffect(() => {
    if (!open || resolved) return;
    const query = code.trim();
    const timeout = window.setTimeout(async () => {
      if (query.length < 3 || looksLikeCredential(query)) {
        setResults([]);
        return;
      }
      setSearching(true);
      const result = await searchConvenioMembersAction(query);
      setSearching(false);
      setResults("error" in result ? [] : result.results);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [code, open, resolved]);

  function handlePick(memberId: string) {
    setError(undefined);
    startTransition(async () => {
      const result = await validateConvenioMemberByIdAction(memberId);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setResults([]);
      setResolved(result);
    });
  }

  function handleValidate() {
    if (!code.trim()) return;
    if (!looksLikeCredential(code)) {
      // Nome/CPF: Enter escolhe o resultado se só houver um.
      if (results.length === 1) handlePick(results[0].id);
      return;
    }
    setError(undefined);
    startTransition(async () => {
      const result = await validateConvenioCredentialAction(code);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setResolved(result);
    });
  }

  function handleConfirm() {
    if (!resolved) return;
    onConfirm(resolved);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Convênio corporativo"
      description={
        resolved
          ? "Confira se é essa mesma pessoa antes de aplicar."
          : "Escaneie o QR, digite o código de 6 dígitos ou busque pelo nome ou CPF do colaborador."
      }
      footer={
        resolved ? (
          <>
            <Button type="button" variant="secondary" fullWidth={false} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="button" variant="brand" fullWidth={false} onClick={handleConfirm}>
              Confirmar e aplicar
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="secondary" fullWidth={false} onClick={onClose}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="brand"
              fullWidth={false}
              disabled={isPending || !code.trim()}
              onClick={handleValidate}
            >
              {isPending ? "Validando..." : "Validar"}
            </Button>
          </>
        )
      }
    >
      <FormBanner message={error} variant="error" />

      {resolved ? (
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- selfie em blob storage, domínio variável */}
          <img
            src={resolved.member.selfieUrl}
            alt={resolved.member.name}
            className="h-20 w-20 shrink-0 rounded-full object-cover"
          />
          <div>
            <p className="text-base font-semibold text-foreground">{resolved.member.name}</p>
            <p className="text-sm text-text-muted">Convênio {resolved.convenio.name}</p>
            <p className="mt-1 text-sm font-medium text-emerald-700">
              Benefício: {formatBRL(resolved.benefitAmount)}
            </p>
          </div>
        </div>
      ) : (
        <Input
          ref={inputRef}
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleValidate();
            }
          }}
          placeholder="Código de 6 dígitos, QR, nome ou CPF"
          disabled={isPending}
        />
      )}

      {!resolved && (searching || results.length > 0 || (code.trim().length >= 3 && !looksLikeCredential(code))) && (
        <div className="mt-3">
          {searching && results.length === 0 ? (
            <p className="text-sm text-text-muted">Buscando...</p>
          ) : results.length === 0 ? (
            <p className="text-sm text-text-muted">Ninguém encontrado com esse nome ou CPF.</p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {results.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => handlePick(m.id)}
                    disabled={isPending}
                    className="flex w-full items-center gap-3 rounded-xl border-2 border-border p-2 text-left hover:border-brand disabled:opacity-50"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- selfie em blob storage, domínio variável */}
                    <img src={m.selfieUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground">{m.name}</span>
                      <span className="block truncate text-xs text-text-muted">
                        {m.convenioName} · CPF {m.maskedDocument}
                      </span>
                    </span>
                    <span
                      className={
                        m.status === "ACTIVE"
                          ? "shrink-0 rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand"
                          : "shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning"
                      }
                    >
                      {MEMBER_STATUS_LABELS[m.status] ?? m.status}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Dialog>
  );
}
