"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listActiveEmployeesAction, type ActiveEmployeeOption } from "./actions";

/** Intervalo mínimo entre duas consultas da lista. */
const MIN_INTERVAL_MS = 15_000;

/**
 * Lista de quem pode ser escolhido numa tela que fica aberta o dia todo no
 * caixa. Sem isto, quem foi arquivado continuava na lista até alguém recarregar
 * a página. Atualiza quando a tela volta a ser usada e ao abrir o seletor
 * (`refresh` no `onFocus`).
 */
export function useActiveEmployees(initial: ActiveEmployeeOption[]) {
  const [employees, setEmployees] = useState(initial);
  const lastRef = useRef(0);

  const refresh = useCallback(() => {
    if (Date.now() - lastRef.current < MIN_INTERVAL_MS) return;
    lastRef.current = Date.now();
    // Sem internet fica a lista anterior: o servidor recusa arquivado de qualquer forma.
    listActiveEmployeesAction().then(setEmployees, () => {});
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return { employees, refresh };
}
