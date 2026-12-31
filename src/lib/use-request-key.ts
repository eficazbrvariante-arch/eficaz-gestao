import { useState } from "react";

/** Chave de um envio: a mesma até dar certo, uma nova depois (`renew`). */
export function useRequestKey() {
  const [key, setKey] = useState(() => crypto.randomUUID());
  return { key, renew: () => setKey(crypto.randomUUID()) };
}
