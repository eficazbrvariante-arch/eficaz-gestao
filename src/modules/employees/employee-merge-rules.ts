import { todayISO } from "@/lib/format";
import { computeWorkedMinutesForDay } from "@/modules/attendance/attendance-rules";
import type { AttendanceEntryType } from "@/generated/prisma/enums";

type WorkedEntry = { type: AttendanceEntryType; occurredAt: Date };

export type MergeSourceAttendance = {
  entries: WorkedEntry[];
  /** Fim do último pagamento por horas deste cadastro (`YYYY-MM-DD`), ou `null` se nunca houve. */
  coveredThrough: string | null;
};

export type UncoveredHours = {
  days: { date: string; minutes: number }[];
  totalMinutes: number;
  /** Dias com marcação sem saída — sem corrigir, não dá para saber quanto falta pagar. */
  incompleteDays: string[];
};

function groupByDay(entries: WorkedEntry[]) {
  const byDay = new Map<string, WorkedEntry[]>();
  for (const entry of entries) {
    const key = todayISO(entry.occurredAt);
    byDay.set(key, [...(byDay.get(key) ?? []), entry]);
  }
  return byDay;
}

/**
 * Horas que deixariam de ser pagas ao juntar os cadastros: o pagamento por
 * horas nunca reconta dias até o fim do último período lançado (ver
 * `clampPeriodToUnpaid`), e o cadastro unificado herda o fim mais recente. Se
 * um cadastro foi pago até 31/10 e o outro tem horas em aberto antes disso,
 * essas horas sumiriam em silêncio. Num dia pago só em parte, desconta o que
 * já foi pago, respeitando a sobreposição de horários.
 */
export function computeUncoveredHours(
  sources: MergeSourceAttendance[],
  now: Date = new Date()
): UncoveredHours {
  const lastCovered = sources.reduce<string | null>(
    (max, { coveredThrough }) => (coveredThrough && (!max || coveredThrough > max) ? coveredThrough : max),
    null
  );
  const result: UncoveredHours = { days: [], totalMinutes: 0, incompleteDays: [] };
  if (!lastCovered) return result;

  const todayKey = todayISO(now);
  const perSource = sources.map((source) => ({ ...source, byDay: groupByDay(source.entries) }));
  const allDays = new Set(perSource.flatMap((source) => [...source.byDay.keys()]));

  for (const date of [...allDays].sort()) {
    if (date > lastCovered) continue;
    const withEntries = perSource.filter((source) => source.byDay.has(date));
    const isPaid = (source: (typeof perSource)[number]) =>
      source.coveredThrough !== null && date <= source.coveredThrough;
    if (withEntries.every(isPaid)) continue;

    const worked = computeWorkedMinutesForDay(
      withEntries.flatMap((source) => source.byDay.get(date) ?? []),
      date === todayKey,
      now
    );
    if (worked.incomplete || worked.open) {
      result.incompleteDays.push(date);
      continue;
    }
    const paid = computeWorkedMinutesForDay(
      withEntries.filter(isPaid).flatMap((source) => source.byDay.get(date) ?? []),
      date === todayKey,
      now
    );
    const minutes = Math.max(0, worked.workedMinutes - paid.workedMinutes);
    if (minutes > 0) {
      result.days.push({ date, minutes });
      result.totalMinutes += minutes;
    }
  }

  return result;
}
