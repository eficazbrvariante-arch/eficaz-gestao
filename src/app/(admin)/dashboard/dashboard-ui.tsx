import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { clsx } from "@/lib/clsx";
import { CardTitle } from "@/components/ui/card";

/** Cada indicador tem a sua cor, sempre com ícone e nome: a cor só ajuda a achar, não informa nada sozinha. */
const TONES = {
  green: { box: "border-green-500/50 from-green-500/20", icon: "from-green-400 to-green-600" },
  teal: { box: "border-teal-500/50 from-teal-500/20", icon: "from-teal-300 to-teal-600" },
  blue: { box: "border-sky-500/50 from-sky-500/20", icon: "from-sky-300 to-sky-600" },
  violet: { box: "border-violet-500/50 from-violet-500/20", icon: "from-violet-400 to-violet-600" },
  amber: { box: "border-amber-500/50 from-amber-500/20", icon: "from-amber-300 to-amber-600" },
  red: { box: "border-red-500/50 from-red-500/20", icon: "from-red-400 to-red-600" },
} as const;

export type StatTone = keyof typeof TONES;

export function StatTile({
  label,
  value,
  tone,
  icon: Icon,
  children,
}: {
  label: string;
  value: ReactNode;
  tone: StatTone;
  icon: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <div className={clsx("rounded-xl border bg-gradient-to-br to-surface p-3 sm:p-4", TONES[tone].box)}>
      <div className="flex items-center gap-2">
        <span
          className={clsx(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-inner",
            TONES[tone].icon
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
        </span>
        <p className="min-w-0 text-sm leading-tight text-foreground">{label}</p>
      </div>
      <p className="mt-2 whitespace-nowrap text-lg font-bold sm:text-xl xl:text-lg 2xl:text-2xl tabular-nums text-foreground">{value}</p>
      {children}
    </div>
  );
}

export function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <CardTitle className="flex items-center gap-2 text-base">
      <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-brand" />
      <span>{children}</span>
    </CardTitle>
  );
}

const MEDALS = ["from-amber-300 to-amber-500", "from-slate-200 to-slate-400", "from-orange-300 to-orange-500"];

/** Posição no ranking: ouro, prata e bronze; do 4º em diante, neutro. */
export function RankBadge({ position }: { position: number }) {
  const medal = MEDALS[position - 1];
  return (
    <span
      className={clsx(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums",
        medal ? `bg-gradient-to-br text-brand-contrast ${medal}` : "bg-surface-elevated text-foreground"
      )}
    >
      {position}
    </span>
  );
}
