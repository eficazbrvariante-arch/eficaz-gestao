import { describe, expect, it } from "vitest";
import {
  computeBreakBalance,
  computeDailyBalanceMinutes,
  computeWorkedMinutes,
  formatBalanceMinutes,
  formatWorkedMinutes,
  getAllowedAttendanceTypes,
  getNextExpectedAttendanceType,
  parseAttendanceSettings,
  resolveEffectiveAttendanceEntry,
} from "./attendance-rules";

describe("getAllowedAttendanceTypes", () => {
  const at = (time: string) => new Date(`2026-10-02T${time}:00-03:00`);

  it("dia vazio: só a entrada (obrigatória)", () => {
    expect(getAllowedAttendanceTypes([])).toEqual(["CLOCK_IN"]);
  });

  it("depois da entrada: escolhe entre intervalo e fim de expediente", () => {
    expect(getAllowedAttendanceTypes([{ type: "CLOCK_IN", occurredAt: at("13:00") }])).toEqual([
      "BREAK_START",
      "CLOCK_OUT",
    ]);
  });

  it("no intervalo: só o retorno; depois do retorno: só a saída", () => {
    const entrada = { type: "CLOCK_IN" as const, occurredAt: at("13:00") };
    const intervalo = { type: "BREAK_START" as const, occurredAt: at("15:00") };
    expect(getAllowedAttendanceTypes([entrada, intervalo])).toEqual(["BREAK_END"]);
    expect(
      getAllowedAttendanceTypes([entrada, intervalo, { type: "BREAK_END", occurredAt: at("15:30") }])
    ).toEqual(["CLOCK_OUT"]);
  });

  it("depois da saída: nada (dia encerrado), com ou sem intervalo", () => {
    expect(
      getAllowedAttendanceTypes([
        { type: "CLOCK_IN", occurredAt: at("13:00") },
        { type: "CLOCK_OUT", occurredAt: at("18:00") },
      ])
    ).toEqual([]);
  });
});

describe("getNextExpectedAttendanceType", () => {
  it("dia vazio: próxima marcação é a entrada", () => {
    expect(getNextExpectedAttendanceType([])).toBe("CLOCK_IN");
  });

  it("depois de CLOCK_IN: próxima é BREAK_START", () => {
    expect(
      getNextExpectedAttendanceType([{ type: "CLOCK_IN", occurredAt: new Date("2026-08-09T08:00:00-03:00") }])
    ).toBe("BREAK_START");
  });

  it("depois de CLOCK_IN + BREAK_START: próxima é BREAK_END", () => {
    expect(
      getNextExpectedAttendanceType([
        { type: "CLOCK_IN", occurredAt: new Date("2026-08-09T08:00:00-03:00") },
        { type: "BREAK_START", occurredAt: new Date("2026-08-09T12:00:00-03:00") },
      ])
    ).toBe("BREAK_END");
  });

  it("ciclo completo: próxima é CLOCK_OUT", () => {
    expect(
      getNextExpectedAttendanceType([
        { type: "CLOCK_IN", occurredAt: new Date("2026-08-09T08:00:00-03:00") },
        { type: "BREAK_START", occurredAt: new Date("2026-08-09T12:00:00-03:00") },
        { type: "BREAK_END", occurredAt: new Date("2026-08-09T13:00:00-03:00") },
      ])
    ).toBe("CLOCK_OUT");
  });

  it("depois de CLOCK_OUT: dia encerrado, não há próxima marcação", () => {
    expect(
      getNextExpectedAttendanceType([
        { type: "CLOCK_IN", occurredAt: new Date("2026-08-09T08:00:00-03:00") },
        { type: "BREAK_START", occurredAt: new Date("2026-08-09T12:00:00-03:00") },
        { type: "BREAK_END", occurredAt: new Date("2026-08-09T13:00:00-03:00") },
        { type: "CLOCK_OUT", occurredAt: new Date("2026-08-09T18:00:00-03:00") },
      ])
    ).toBe(null);
  });

  it("ordena por occurredAt antes de decidir — defensivo contra entrada fora de ordem", () => {
    expect(
      getNextExpectedAttendanceType([
        { type: "BREAK_START", occurredAt: new Date("2026-08-09T12:00:00-03:00") },
        { type: "CLOCK_IN", occurredAt: new Date("2026-08-09T08:00:00-03:00") },
      ])
    ).toBe("BREAK_END");
  });
});

describe("resolveEffectiveAttendanceEntry", () => {
  const original = { type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") };

  it("sem correções, devolve o original", () => {
    expect(resolveEffectiveAttendanceEntry(original, [])).toEqual({
      type: "CLOCK_IN",
      occurredAt: original.occurredAt,
      corrected: false,
    });
  });

  it("com uma correção, devolve os valores da correção", () => {
    const correction = {
      newType: "CLOCK_IN" as const,
      newOccurredAt: new Date("2026-08-09T08:05:00-03:00"),
      createdAt: new Date("2026-08-09T10:00:00-03:00"),
    };
    expect(resolveEffectiveAttendanceEntry(original, [correction])).toEqual({
      type: "CLOCK_IN",
      occurredAt: correction.newOccurredAt,
      corrected: true,
    });
  });

  it("com múltiplas correções, devolve sempre a mais recente por createdAt", () => {
    const older = {
      newType: "CLOCK_IN" as const,
      newOccurredAt: new Date("2026-08-09T08:05:00-03:00"),
      createdAt: new Date("2026-08-09T10:00:00-03:00"),
    };
    const newer = {
      newType: "CLOCK_IN" as const,
      newOccurredAt: new Date("2026-08-09T08:10:00-03:00"),
      createdAt: new Date("2026-08-09T11:00:00-03:00"),
    };
    expect(resolveEffectiveAttendanceEntry(original, [older, newer]).occurredAt).toEqual(
      newer.newOccurredAt
    );
  });
});

describe("computeWorkedMinutes", () => {
  it("dia completo (4 marcações) soma os dois intervalos trabalhados descontando o intervalo", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") },
      { type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T12:00:00-03:00") },
      { type: "BREAK_END" as const, occurredAt: new Date("2026-08-09T13:00:00-03:00") },
      { type: "CLOCK_OUT" as const, occurredAt: new Date("2026-08-09T18:00:00-03:00") },
    ];
    // 08:00-12:00 (4h) + 13:00-18:00 (5h) = 9h = 540min
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 540, open: false });
  });

  it("dia sem intervalo (só entrada/saída) calcula direto", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") },
      { type: "CLOCK_OUT" as const, occurredAt: new Date("2026-08-09T17:00:00-03:00") },
    ];
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 540, open: false });
  });

  it("dia só com CLOCK_IN (ainda em andamento) não fecha um total, sinaliza em aberto", () => {
    const entries = [{ type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") }];
    const now = new Date("2026-08-09T10:00:00-03:00");
    expect(computeWorkedMinutes(entries, now)).toEqual({ workedMinutes: 120, open: true });
  });

  it("sem CLOCK_IN, não há como calcular", () => {
    expect(computeWorkedMinutes([])).toEqual({ workedMinutes: 0, open: false });
  });

  it("em intervalo agora (BREAK_START sem BREAK_END): não conta o tempo de intervalo", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") },
      { type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T12:00:00-03:00") },
    ];
    const now = new Date("2026-08-09T12:30:00-03:00");
    expect(computeWorkedMinutes(entries, now)).toEqual({ workedMinutes: 240, open: true });
  });

  const at = (time: string) => new Date(`2026-08-09T${time}:00-03:00`);

  it("dois turnos em horários diferentes no mesmo dia são somados", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: at("08:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("12:00") },
      { type: "CLOCK_IN" as const, occurredAt: at("14:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("18:00") },
    ];
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 480, open: false });
  });

  it("dois turnos sobrepostos contam o trecho comum uma vez só", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: at("08:00") },
      { type: "CLOCK_IN" as const, occurredAt: at("10:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("12:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("14:00") },
    ];
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 360, open: false });
  });

  it("turno dentro do intervalo do outro conta como trabalhado", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: at("08:00") },
      { type: "BREAK_START" as const, occurredAt: at("12:00") },
      { type: "CLOCK_IN" as const, occurredAt: at("12:15") },
      { type: "CLOCK_OUT" as const, occurredAt: at("12:45") },
      { type: "BREAK_END" as const, occurredAt: at("13:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("17:00") },
    ];
    // 08:00-12:00 + 12:15-12:45 + 13:00-17:00 = 8h30
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 510, open: false });
  });

  it("segundo turno sem saída deixa o dia em aberto", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: at("08:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("12:00") },
      { type: "CLOCK_IN" as const, occurredAt: at("14:00") },
    ];
    expect(computeWorkedMinutes(entries, at("15:00"))).toEqual({ workedMinutes: 300, open: true });
  });

  it("saída direto do intervalo não conta o tempo depois da saída para o intervalo", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: at("08:00") },
      { type: "BREAK_START" as const, occurredAt: at("12:00") },
      { type: "CLOCK_OUT" as const, occurredAt: at("13:00") },
    ];
    expect(computeWorkedMinutes(entries)).toEqual({ workedMinutes: 240, open: false });
  });
});

describe("formatWorkedMinutes", () => {
  it("horas e minutos", () => expect(formatWorkedMinutes(510)).toBe("8h 30min"));
  it("só horas", () => expect(formatWorkedMinutes(480)).toBe("8h"));
  it("só minutos", () => expect(formatWorkedMinutes(45)).toBe("45min"));
  it("zero", () => expect(formatWorkedMinutes(0)).toBe("0min"));
});

describe("parseAttendanceSettings", () => {
  it("sem configuração, usa 8h de jornada e 1h de intervalo", () => {
    expect(parseAttendanceSettings(null)).toEqual({ dailyMinutes: 480, breakMinutes: 60 });
    expect(parseAttendanceSettings(undefined)).toEqual({ dailyMinutes: 480, breakMinutes: 60 });
    expect(parseAttendanceSettings({})).toEqual({ dailyMinutes: 480, breakMinutes: 60 });
  });

  it("usa os valores configurados quando válidos", () => {
    expect(parseAttendanceSettings({ dailyMinutes: 360, breakMinutes: 90 })).toEqual({
      dailyMinutes: 360,
      breakMinutes: 90,
    });
  });

  it("ignora valor inválido (não numérico ou <= 0) e cai no padrão", () => {
    expect(parseAttendanceSettings({ dailyMinutes: -10, breakMinutes: "1h" })).toEqual({
      dailyMinutes: 480,
      breakMinutes: 60,
    });
  });
});

describe("computeBreakBalance", () => {
  it("saída à 13h, volta às 14h10 (padrão de 1h) — 10 minutos negativos", () => {
    const entries = [
      { type: "CLOCK_IN" as const, occurredAt: new Date("2026-08-09T08:00:00-03:00") },
      { type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T13:00:00-03:00") },
      { type: "BREAK_END" as const, occurredAt: new Date("2026-08-09T14:10:00-03:00") },
    ];
    expect(computeBreakBalance(entries)).toEqual({ breakMinutes: 70, deltaMinutes: -10 });
  });

  it("voltou antes do esperado — saldo positivo (crédito)", () => {
    const entries = [
      { type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T13:00:00-03:00") },
      { type: "BREAK_END" as const, occurredAt: new Date("2026-08-09T13:50:00-03:00") },
    ];
    expect(computeBreakBalance(entries)).toEqual({ breakMinutes: 50, deltaMinutes: 10 });
  });

  it("sem os dois marcos do intervalo, não há saldo pra calcular", () => {
    expect(
      computeBreakBalance([{ type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T13:00:00-03:00") }])
    ).toBeNull();
  });

  it("respeita intervalo esperado diferente do padrão", () => {
    const entries = [
      { type: "BREAK_START" as const, occurredAt: new Date("2026-08-09T13:00:00-03:00") },
      { type: "BREAK_END" as const, occurredAt: new Date("2026-08-09T14:20:00-03:00") },
    ];
    expect(computeBreakBalance(entries, 90)?.deltaMinutes).toBe(10);
  });
});

describe("computeDailyBalanceMinutes", () => {
  it("trabalhou exatamente 8h — saldo zero", () => {
    expect(computeDailyBalanceMinutes(480)).toBe(0);
  });

  it("trabalhou mais que 8h — saldo positivo (hora extra)", () => {
    expect(computeDailyBalanceMinutes(500)).toBe(20);
  });

  it("trabalhou menos que 8h (ex.: por causa do intervalo maior) — saldo negativo", () => {
    // Mesmo exemplo do intervalo: chegou/saiu no horário certo, só o intervalo
    // 10min maior já reduz o total trabalhado em 10min — o saldo do dia
    // reflete isso sozinho, sem precisar somar o débito do intervalo à parte.
    expect(computeDailyBalanceMinutes(470)).toBe(-10);
  });

  it("respeita jornada esperada diferente do padrão", () => {
    expect(computeDailyBalanceMinutes(360, 360)).toBe(0);
  });
});

describe("formatBalanceMinutes", () => {
  it("positivo", () => expect(formatBalanceMinutes(20)).toBe("+20min"));
  it("negativo", () => expect(formatBalanceMinutes(-97)).toBe("-1h 37min"));
  it("zero", () => expect(formatBalanceMinutes(0)).toBe("0min"));
});
