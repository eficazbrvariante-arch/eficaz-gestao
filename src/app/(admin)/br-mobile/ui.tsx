import { User } from "lucide-react";
import { clsx } from "@/lib/clsx";

export function NoBrMobilePermission() {
  return (
    <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary shadow-sm">
      Seu perfil não tem permissão para esta área do BR Mobile.
    </div>
  );
}

export function PersonPhoto({ url, name, large = false }: { url: string | null; name: string; large?: boolean }) {
  const size = large ? "h-20 w-20" : "h-14 w-14";
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- domínio da imagem não é conhecido em build time
    <img src={url} alt={`Foto de ${name}`} className={clsx(size, "shrink-0 rounded-full border-2 border-brand object-cover")} />
  ) : (
    <span className={clsx(size, "flex shrink-0 items-center justify-center rounded-full border-2 border-border bg-surface-elevated")}>
      <User aria-hidden="true" className="h-6 w-6 text-text-secondary" />
      <span className="sr-only">Sem foto</span>
    </span>
  );
}
