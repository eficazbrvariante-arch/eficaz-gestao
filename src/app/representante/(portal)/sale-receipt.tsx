"use client";

import { useState, type ReactNode } from "react";
import { CheckCircle2, MessageCircle, Printer, Share2 } from "lucide-react";
import { formatBRL, formatDateTime } from "@/lib/format";
import type { ResellerReceipt } from "@/modules/reseller-portal/pdv-service";

/** Contato e site da Eficaz, em destaque no comprovante e na mensagem. */
const STORE_INSTAGRAM = "@eficazbr";
const STORE_SITE = "www.eficazbr.com.br";

const PAYMENT: Record<string, string> ={ CASH: "Dinheiro", PIX: "Pix", DEBIT: "Débito", CREDIT: "Crédito" };

/** Texto do comprovante para mandar pelo WhatsApp (negrito com *asteriscos*). */
function receiptText(receipt: ResellerReceipt) {
  const lines = [
    "*EFICAZ BR — " + receipt.resellerName + "*",
    "*" + STORE_INSTAGRAM + "*",
    "Comprovante de venda nº " + receipt.number + " — " + formatDateTime(receipt.createdAt),
    "_Não é documento fiscal_",
  ];
  if (receipt.customerFirstName) lines.push("Cliente: " + receipt.customerFirstName);
  if (receipt.status === "CANCELED") lines.push("*VENDA CANCELADA*");
  lines.push("");
  for (const item of receipt.items) {
    lines.push(item.quantity + " × " + item.name + " — " + formatBRL(item.total));
  }
  lines.push("");
  if (receipt.discountTotal > 0) {
    lines.push("Subtotal: " + formatBRL(receipt.subtotal));
    lines.push("Desconto: − " + formatBRL(receipt.discountTotal));
  }
  lines.push("*TOTAL: " + formatBRL(receipt.total) + "*");
  lines.push("Pagamento: " + (PAYMENT[receipt.paymentMethod] ?? receipt.paymentMethod));
  lines.push("");
  lines.push("Obrigado pela compra!");
  lines.push(STORE_INSTAGRAM + " · " + STORE_SITE);
  return lines.join("\n");
}

/**
 * Link do WhatsApp com o comprovante. Com número, abre direto na conversa
 * do cliente (DDD + número; sem o 55, ele é colocado); sem número, o próprio
 * WhatsApp pede para escolher o contato.
 */
function whatsappUrl(receipt: ResellerReceipt, phone: string) {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
  return "https://wa.me/" + digits + "?text=" + encodeURIComponent(receiptText(receipt));
}

/** Comprovante da venda — só o que o cliente vê: itens, total e pagamento. */
export function SaleReceipt({
  receipt,
  onNewSale,
  savedNote = "O estoque do expositor já foi atualizado.",
  children,
}: {
  receipt: ResellerReceipt;
  onNewSale?: () => void;
  savedNote?: string;
  /** Entre o aviso e o comprovante (ex.: cadastrar o cliente). */
  children?: ReactNode;
}) {
  const [shareOpen, setShareOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneInvalid = phoneDigits.length > 0 && phoneDigits.length < 10;

  return (
    <div className="mx-auto max-w-md">
      {onNewSale && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-green-600 p-4 text-white print:hidden">
          <CheckCircle2 className="h-8 w-8 shrink-0" />
          <div>
            <p className="text-lg font-bold">Venda registrada!</p>
            <p className="text-sm text-white/90">{savedNote}</p>
          </div>
        </div>
      )}

      {children && <div className="mb-4 print:hidden">{children}</div>}

      <div className="rounded-2xl border border-neutral-200 bg-white p-6 font-mono text-sm text-neutral-900 shadow-sm print:border-0 print:p-0 print:shadow-none">
        <div className="mb-3 text-center">
          <p className="font-sans text-lg font-black italic">
            <span className="text-green-600">E</span>FICAZ <span className="text-green-600">BR</span>
          </p>
          <p className="font-sans text-base font-bold text-green-700">{STORE_INSTAGRAM}</p>
          <p className="font-sans font-semibold">{receipt.resellerName}</p>
          <p className="text-xs text-neutral-500">Comprovante de venda — não é documento fiscal</p>
        </div>
        <div className="mb-3 flex justify-between border-y border-dashed border-neutral-300 py-2 text-xs">
          <span>Venda nº {receipt.number}</span>
          <span>{formatDateTime(receipt.createdAt)}</span>
        </div>
        {receipt.customerFirstName && <p className="mb-2 text-xs">Cliente: {receipt.customerFirstName}</p>}
        {receipt.status === "CANCELED" && (
          <p className="mb-2 text-center font-sans font-bold text-red-600">VENDA CANCELADA</p>
        )}
        <ul className="mb-3 space-y-1">
          {receipt.items.map((item, index) => (
            <li key={index}>
              <p>{item.name}</p>
              <p className="flex justify-between text-neutral-600">
                <span>
                  {item.quantity} × {formatBRL(item.unitPrice)}
                  {item.listPrice > item.unitPrice && (
                    <span className="ml-1 text-xs text-neutral-400 line-through">{formatBRL(item.listPrice)}</span>
                  )}
                </span>
                <span className="text-neutral-900">{formatBRL(item.total)}</span>
              </p>
            </li>
          ))}
        </ul>
        {receipt.discountTotal > 0 && (
          <div className="border-t border-dashed border-neutral-300 pt-2 text-neutral-600">
            <p className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatBRL(receipt.subtotal)}</span>
            </p>
            <p className="flex justify-between text-green-700">
              <span>Desconto</span>
              <span>− {formatBRL(receipt.discountTotal)}</span>
            </p>
          </div>
        )}
        <div className="flex justify-between border-t border-dashed border-neutral-300 pt-2 text-base font-bold">
          <span>TOTAL</span>
          <span>{formatBRL(receipt.total)}</span>
        </div>
        <p className="mt-1 flex justify-between">
          <span>Pagamento</span>
          <span>{PAYMENT[receipt.paymentMethod] ?? receipt.paymentMethod}</span>
        </p>
        <p className="mt-4 text-center text-xs text-neutral-500">Obrigado pela compra!</p>
        <p className="mt-2 text-center font-sans text-sm font-semibold text-neutral-800">
          <span className="text-green-700">{STORE_INSTAGRAM}</span> · {STORE_SITE}
        </p>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 print:hidden">
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center justify-center gap-2 rounded-xl border-2 border-green-600 bg-white px-4 py-3 font-semibold text-green-700"
        >
          <Printer className="h-5 w-5" />
          Imprimir
        </button>
        <button
          type="button"
          onClick={() => setShareOpen((open) => !open)}
          aria-expanded={shareOpen}
          className="flex items-center justify-center gap-2 rounded-xl border-2 border-green-600 bg-white px-4 py-3 font-semibold text-green-700"
        >
          <Share2 className="h-5 w-5" />
          Compartilhar
        </button>
        {onNewSale && (
          <button
            type="button"
            onClick={onNewSale}
            autoFocus
            className="col-span-2 rounded-xl bg-green-600 px-4 py-3 font-bold text-white hover:bg-green-700"
          >
            Nova venda
          </button>
        )}
      </div>

      {shareOpen && (
        <div className="mt-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm print:hidden">
          <label htmlFor="receipt-phone" className="mb-1 block text-sm font-semibold text-neutral-800">
            WhatsApp do cliente <span className="font-normal text-neutral-500">(opcional)</span>
          </label>
          <input
            id="receipt-phone"
            type="tel"
            inputMode="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(47) 99999-9999"
            className="mb-1 w-full rounded-xl border border-neutral-300 px-3 py-2 text-base text-neutral-900"
          />
          <p className={phoneInvalid ? "mb-3 text-xs text-red-600" : "mb-3 text-xs text-neutral-500"}>
            {phoneInvalid
              ? "Número incompleto: coloque o DDD e o número."
              : "Sem número, o WhatsApp abre para você escolher o contato."}
          </p>
          <a
            href={phoneInvalid ? undefined : whatsappUrl(receipt, phone)}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={phoneInvalid}
            className={
              phoneInvalid
                ? "flex items-center justify-center gap-2 rounded-xl bg-neutral-300 px-4 py-3 font-bold text-white"
                : "flex items-center justify-center gap-2 rounded-xl bg-[#25D366] px-4 py-3 font-bold text-white hover:brightness-95"
            }
          >
            <MessageCircle className="h-5 w-5" />
            Enviar pelo WhatsApp
          </a>
        </div>
      )}
    </div>
  );
}
