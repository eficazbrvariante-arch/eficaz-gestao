"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Pencil, X } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { useToast } from "@/components/ui/toast";

type SavedOptions = {
  message?: string;
  /** Mantém o painel aberto (ex.: ainda falta enviar a senha nova). */
  keepOpen?: boolean;
};

const PanelContext = createContext<((options?: SavedOptions) => void) | null>(null);

/**
 * Avisa o painel "Editar dados" de que o formulário foi salvo. Devolve `null`
 * fora de um painel (ex.: nas telas de cadastro novo).
 */
export function useEditPanel() {
  return useContext(PanelContext);
}

/**
 * Botão que abre o formulário num painel grande, sem sair da página. A tela
 * mostra só o resumo dos dados; o formulário existe apenas com o painel aberto,
 * então fechar sem salvar descarta o que foi digitado (com confirmação).
 */
export function EditPanel({
  title,
  description,
  label = "Editar dados",
  icon,
  wide = false,
  children,
}: {
  title: string;
  description?: string;
  label?: string;
  icon?: ReactNode;
  /** Para tabelas: usa quase toda a largura da tela. */
  wide?: boolean;
  children: ReactNode;
}) {
  const showToast = useToast();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dirtyRef = useRef(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.showModal();
    // A página atrás não rola enquanto o painel está aberto.
    // O espaço da barra de rolagem é mantido para a tela não "pular".
    const { overflow, paddingRight } = document.body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
    return () => {
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
    };
  }, [open]);

  function openPanel() {
    dirtyRef.current = false;
    setOpen(true);
  }

  function close() {
    // Fecha pelo próprio <dialog>, para o foco voltar ao botão que abriu.
    dialogRef.current?.close();
  }

  function requestClose() {
    if (dirtyRef.current && !window.confirm("Fechar sem salvar? O que você digitou será perdido.")) return;
    close();
  }

  function onSaved({ message, keepOpen = false }: SavedOptions = {}) {
    dirtyRef.current = false;
    if (keepOpen) return;
    close();
    if (message) showToast(message);
  }

  function onChange(event: FormEvent<HTMLElement>) {
    // Campos de busca e filtro não são alteração a salvar.
    if (!(event.target as HTMLElement).closest("[data-panel-ignore]")) dirtyRef.current = true;
  }

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        aria-haspopup="dialog"
        aria-label={label === "Editar dados" ? `Editar dados: ${title}` : undefined}
        className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
      >
        {icon ?? <Pencil aria-hidden="true" className="h-4 w-4" />}
        {label}
      </button>

      {open && (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          onClose={(event) => {
            if (event.target === dialogRef.current) setOpen(false);
          }}
          onCancel={(event) => {
            if (event.target !== dialogRef.current) return;
            event.preventDefault();
            requestClose();
          }}
          className={clsx(
            "fixed inset-0 m-auto h-fit max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-hidden rounded-2xl border border-border-active bg-surface p-0 text-left text-foreground shadow-xl backdrop:bg-black/70",
            wide ? "max-w-6xl" : "max-w-3xl"
          )}
        >
          <div className="flex max-h-[calc(100dvh-1.75rem)] flex-col">
            <div className="flex items-start justify-between gap-3 border-b border-border bg-surface-elevated px-4 py-3 sm:px-6">
              <div className="min-w-0">
                <h2 id={titleId} className="text-lg font-bold text-foreground">
                  {title}
                </h2>
                {description && <p className="text-sm text-text-secondary">{description}</p>}
              </div>
              <button
                type="button"
                onClick={requestClose}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-semibold text-foreground hover:bg-surface-hover"
              >
                <X aria-hidden="true" className="h-4 w-4" />
                Fechar
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto p-4 sm:p-6" onChange={onChange}>
              <PanelContext.Provider value={onSaved}>{children}</PanelContext.Provider>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

/**
 * Versão que economiza espaço: o quadro mostra só o título e uma linha de
 * resumo, e o formulário abre embaixo, no próprio quadro, ao clicar em editar.
 */
export function InlineEdit({
  heading,
  name,
  summary,
  children,
}: {
  heading: ReactNode;
  /** Do que são os dados, para o leitor de tela. */
  name: string;
  summary: ReactNode;
  children: ReactNode;
}) {
  const showToast = useToast();
  const regionId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dirtyRef = useRef(false);
  const [open, setOpen] = useState(false);

  function close() {
    dirtyRef.current = false;
    setOpen(false);
    buttonRef.current?.focus();
  }

  function toggle() {
    if (!open) {
      setOpen(true);
      return;
    }
    if (dirtyRef.current && !window.confirm("Fechar sem salvar? O que você digitou será perdido.")) return;
    close();
  }

  function onSaved({ message, keepOpen = false }: SavedOptions = {}) {
    dirtyRef.current = false;
    if (keepOpen) return;
    close();
    if (message) showToast(message);
  }

  const Icon = open ? X : Pencil;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 [&_h2]:mb-0">
        {heading}
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? regionId : undefined}
          aria-label={`${open ? "Fechar" : "Editar dados"}: ${name}`}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground hover:border-border-active hover:bg-surface-hover"
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
          {open ? "Fechar" : "Editar dados"}
        </button>
      </div>
      <p className="mt-2 break-words text-sm text-text-secondary">{summary}</p>
      {open && (
        <div
          id={regionId}
          className="mt-4 border-t border-border pt-4"
          onChange={() => {
            dirtyRef.current = true;
          }}
        >
          <PanelContext.Provider value={onSaved}>{children}</PanelContext.Provider>
        </div>
      )}
    </>
  );
}
