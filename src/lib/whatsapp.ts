import { onlyDigits } from "@/lib/validations/order";

/**
 * Link que abre o WhatsApp já com uma mensagem preenchida. Usado por todo
 * ponto de contato de WhatsApp da loja pública (botão flutuante, rodapé,
 * confirmação de pedido, CTA de interesse no produto) — mesma limpeza de
 * dígitos e mesmo `encodeURIComponent` em todo lugar, sem reimplementar.
 */
export function buildWhatsappLink(phone: string, message: string): string {
  const digits = onlyDigits(phone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * Número pronto para o `wa.me`. Cadastro antigo guarda só DDD + número: aí
 * entra o 55. Sem telefone, ou com número incompleto, devolve `null`.
 */
export function whatsappNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = onlyDigits(phone);
  if (phone.trim().startsWith("+")) return digits.length >= 8 ? digits : null;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length === 12 || digits.length === 13 ? digits : null;
}
