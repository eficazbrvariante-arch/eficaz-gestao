/** Próximo código livre no formato `MB-001`, a partir do maior já usado. */
export function nextMobileCode(used: (string | null)[]) {
  const max = used.reduce((acc, code) => Math.max(acc, Number(/^MB-(\d+)$/i.exec(code ?? "")?.[1] ?? 0)), 0);
  return `MB-${String(max + 1).padStart(3, "0")}`;
}

/** CPF para quem não é Admin: só os 3 do meio, o bastante para conferir. */
export function maskCpf(digits: string) {
  return digits.length === 11 ? `***.${digits.slice(3, 6)}.***-**` : "***";
}

export function formatCpf(digits: string) {
  return digits.length === 11
    ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`
    : digits;
}
