"use client";

import { useCallback, useEffect, useState } from "react";

const REFRESH_MS = 60_000;

/**
 * Mantém um quadro do Dashboard (ou os avisos do PDV) atualizado: a cada minuto e ao voltar para a
 * aba, só enquanto ela está à vista. Um `initial` novo do servidor (navegação,
 * F5) vale mais que a última atualização.
 */
export function useAutoRefresh<T>(initial: T, load: () => Promise<T | null>) {
  const [refreshed, setRefreshed] = useState<{ from: T; data: T } | null>(null);
  const [offline, setOffline] = useState(false);

  const setData = useCallback((data: T) => setRefreshed({ from: initial, data }), [initial]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const data = await load();
        if (!active || !data) return;
        setData(data);
        setOffline(false);
      } catch {
        if (active) setOffline(true);
      }
    };
    const id = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load, setData]);

  return { data: refreshed?.from === initial ? refreshed.data : initial, offline, setData };
}
