"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ClipboardList, Receipt, Search, ShoppingBag, Tag, User, Wrench, type LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { normalizeText } from "@/lib/text";
import { globalSearchAction } from "@/app/(admin)/search-actions";
import type { SearchResult } from "@/modules/search/global-search-service";
import { MIN_SEARCH_LENGTH, parseRecordNumber } from "@/modules/search/search-scope";
import { navItemsForRole } from "./nav-items";
import type { UserRole } from "@/generated/prisma/enums";

const DEBOUNCE_MS = 250;
const PAGE_LIMIT = 4;

type Row = {
  key: string;
  group: string;
  icon: LucideIcon;
  title: string;
  detail?: string;
  href: string | null;
};

const KIND: Record<SearchResult["kind"], { group: string; icon: LucideIcon }> = {
  sale: { group: "Vendas", icon: Receipt },
  order: { group: "Pedidos online", icon: ShoppingBag },
  repair: { group: "Assistência Técnica", icon: Wrench },
  product: { group: "Produtos", icon: Tag },
  customer: { group: "Clientes", icon: User },
};

const isSearchable = (term: string) => term.length >= MIN_SEARCH_LENGTH || parseRecordNumber(term) !== null;

/**
 * Busca geral (F2): produto, cliente, venda, pedido, OS e telas do menu.
 *
 * Não aparece no PDV de propósito: lá o leitor de código de barras digita e
 * aperta Enter sozinho — com esta busca aberta por engano, isso trocaria de
 * página e perderia a venda em andamento. O PDV tem a busca dele.
 */
export function GlobalSearch({ role }: { role: UserRole }) {
  const pathname = usePathname();
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const request = useRef(0);
  const enterPressed = useRef(false);

  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ term: string; results: SearchResult[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(0);

  const hidden = pathname === "/pdv" || pathname.startsWith("/pdv/");
  const query = term.trim();
  const searchable = isSearchable(query);
  const loading = searchable && !failed && found?.term !== query;

  const buildRows = (text: string, results: SearchResult[]): Row[] => {
    const wanted = normalizeText(text);
    const pages =
      wanted.length >= MIN_SEARCH_LENGTH
        ? navItemsForRole(role)
            .filter((item) => item.available && normalizeText(item.label).includes(wanted))
            .slice(0, PAGE_LIMIT)
        : [];
    return [
      ...pages.map((item) => ({
        key: `page-${item.href}`,
        group: "Telas",
        icon: item.icon,
        title: item.label,
        href: item.href,
      })),
      ...results.map((result) => ({
        key: `${result.kind}-${result.id}`,
        ...KIND[result.kind],
        title: result.title,
        detail: result.detail,
        href: result.href,
      })),
    ];
  };
  const rows = buildRows(query, searchable && found?.term === query ? found.results : []);

  useEffect(() => {
    if (hidden) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "F2" || event.ctrlKey || event.altKey || event.metaKey) return;
      // Outra janela aberta (ex.: confirmar pagamento): não abre por cima dela.
      if (document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) return;
      event.preventDefault();
      dialogRef.current?.showModal();
      inputRef.current?.select();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  if (hidden) return null;

  const go = (href: string | null | undefined) => {
    if (!href) return;
    dialogRef.current?.close();
    router.push(href);
  };

  const reset = () => {
    window.clearTimeout(timer.current);
    request.current += 1;
    enterPressed.current = false;
    setTerm("");
    setFound(null);
    setFailed(false);
    setSelected(0);
  };

  const runSearch = async (text: string) => {
    const id = ++request.current;
    try {
      const results = await globalSearchAction(text);
      // Resposta atrasada de um texto que já mudou não pode sobrescrever a atual.
      if (id !== request.current) return;
      setFound({ term: text, results });
      if (enterPressed.current) {
        enterPressed.current = false;
        go(buildRows(text, results)[0]?.href);
      }
    } catch {
      if (id !== request.current) return;
      enterPressed.current = false;
      setFailed(true);
    }
  };

  const onChange = (value: string) => {
    setTerm(value);
    setSelected(0);
    setFailed(false);
    enterPressed.current = false;
    request.current += 1;
    window.clearTimeout(timer.current);
    const text = value.trim();
    if (isSearchable(text)) timer.current = window.setTimeout(() => void runSearch(text), DEBOUNCE_MS);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (selected + step + rows.length) % rows.length;
      setSelected(next);
      document.getElementById(`busca-geral-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Leitor digita e já aperta Enter: espera o resultado em vez de ignorar.
      if (loading) enterPressed.current = true;
      else go(rows[selected]?.href);
    }
  };

  return (
    <>
      <button
        type="button"
        data-mve="A8"
        onClick={() => dialogRef.current?.showModal()}
        aria-keyshortcuts="F2"
        aria-label="Buscar produto, cliente, venda, pedido ou tela"
        className="flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm text-text-secondary hover:bg-surface-hover sm:w-full sm:max-w-md sm:shrink"
      >
        <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span className="hidden min-w-0 flex-1 truncate text-left sm:block">Buscar produto, cliente, venda...</span>
        <kbd className="hidden rounded border border-border px-1.5 font-sans text-xs md:block">F2</kbd>
      </button>

      <dialog
        ref={dialogRef}
        aria-label="Busca geral"
        onClose={(event) => {
          // O evento chega atrasado: se já reabriram (Esc e F2 seguidos), limpar
          // aqui apagaria o que acabou de ser digitado.
          if (!event.currentTarget.open) reset();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="mx-auto mt-[10vh] w-[calc(100%-2rem)] max-w-xl rounded-xl border border-border bg-surface-elevated p-0 text-foreground backdrop:bg-black/60"
      >
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search aria-hidden="true" className="h-5 w-5 shrink-0 text-text-secondary" />
          <input
            ref={inputRef}
            autoFocus
            type="text"
            role="combobox"
            aria-label="Buscar"
            aria-expanded={rows.length > 0}
            aria-controls="busca-geral-lista"
            aria-activedescendant={rows.length > 0 ? `busca-geral-${selected}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={term}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Nome, código, telefone ou número"
            className="min-w-0 flex-1 bg-transparent py-4 text-base text-foreground outline-none placeholder:text-text-secondary"
          />
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="shrink-0 rounded-md border border-border px-2 py-1 text-xs text-text-secondary hover:bg-surface-hover"
          >
            Fechar
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          <ul id="busca-geral-lista" role="listbox" aria-label="Resultados">
            {rows.map((row, index) => {
              const Icon = row.icon;
              return (
                <li key={row.key} role="presentation">
                  {row.group !== rows[index - 1]?.group && (
                    <p aria-hidden="true" className="px-3 pb-1 pt-2 text-xs font-semibold text-text-secondary">
                      {row.group}
                    </p>
                  )}
                  <div
                    id={`busca-geral-${index}`}
                    role="option"
                    aria-selected={index === selected}
                    aria-disabled={row.href ? undefined : true}
                    onMouseMove={() => setSelected(index)}
                    onClick={() => go(row.href)}
                    className={clsx(
                      "flex min-h-11 items-center gap-3 rounded-md px-3 py-2",
                      row.href ? "cursor-pointer" : "cursor-default",
                      index === selected && "bg-surface-hover ring-1 ring-inset ring-border-active"
                    )}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-text-secondary" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{row.title}</span>
                      {row.detail && <span className="block text-xs text-text-secondary">{row.detail}</span>}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div role="status" className="px-3 text-sm text-text-secondary">
            {failed ? (
              <p className="flex items-center gap-2 py-3">
                Não foi possível buscar agora.
                <button
                  type="button"
                  className="font-medium text-foreground underline"
                  onClick={() => {
                    setFailed(false);
                    void runSearch(query);
                  }}
                >
                  Tentar de novo
                </button>
              </p>
            ) : loading ? (
              <p className="py-3">Buscando...</p>
            ) : searchable && rows.length === 0 ? (
              <p className="py-3">Nada encontrado para “{query}”.</p>
            ) : !searchable ? (
              <p className="flex items-center gap-2 py-3">
                <ClipboardList aria-hidden="true" className="h-4 w-4 shrink-0" />
                Digite 2 letras ou o número da venda, do pedido ou da OS.
              </p>
            ) : null}
          </div>
        </div>
      </dialog>
    </>
  );
}
