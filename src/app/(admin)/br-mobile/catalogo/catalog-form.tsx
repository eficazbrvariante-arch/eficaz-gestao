"use client";

import { useState, useTransition } from "react";
import { clsx } from "@/lib/clsx";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { setCatalogAction } from "../actions";

type Category = { id: string; name: string; parentId: string | null; mobileCatalog: boolean; products: number };

export function CatalogForm({ categories }: { categories: Category[] }) {
  const [selected, setSelected] = useState(() => new Set(categories.filter((c) => c.mobileCatalog).map((c) => c.id)));
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();
  const ids = new Set(categories.map((c) => c.id));
  const roots = categories.filter((c) => !c.parentId || !ids.has(c.parentId));

  function toggle(id: string) {
    setFeedback({});
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  const row = (category: Category, parentOn: boolean) => {
    const on = selected.has(category.id) || parentOn;
    return (
      <label
        key={category.id}
        className={clsx(
          "flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm",
          on ? "border-brand bg-brand/10" : "border-border bg-surface-elevated",
          parentOn ? "cursor-default" : "cursor-pointer hover:bg-surface-hover"
        )}
      >
        <input
          type="checkbox"
          checked={on}
          disabled={parentOn}
          onChange={() => toggle(category.id)}
          className="h-5 w-5 accent-green-500"
        />
        <span className="min-w-0 flex-1 font-medium text-foreground">{category.name}</span>
        <span className="text-xs text-text-secondary">{category.products === 1 ? "1 produto" : `${category.products} produtos`}</span>
      </label>
    );
  };

  if (categories.length === 0) return <p className="text-sm text-text-secondary">Nenhuma categoria cadastrada em Produtos.</p>;

  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {roots.map((root) => {
          const children = categories.filter((c) => c.parentId === root.id);
          return (
            <li key={root.id} className="space-y-2">
              {row(root, false)}
              {children.length > 0 && <div className="ml-6 space-y-2">{children.map((c) => row(c, selected.has(root.id)))}</div>}
            </li>
          );
        })}
      </ul>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      <Button
        type="button"
        variant="brand"
        fullWidth={false}
        className="min-h-11"
        disabled={isPending}
        onClick={() => startTransition(async () => setFeedback(await setCatalogAction([...selected])))}
      >
        {isPending ? "Salvando..." : "Salvar catálogo"}
      </Button>
    </div>
  );
}
