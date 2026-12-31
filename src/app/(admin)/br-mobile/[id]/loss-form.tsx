"use client";

import { useState, useTransition } from "react";
import { useRequestKey } from "@/lib/use-request-key";
import { formatBRL } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useEditPanel } from "../../expositores/edit-panel";
import { registerLossAction } from "../actions";

type Type = "LOST" | "THEFT" | "DAMAGED";

/** Formulário de perda, furto ou avaria de um produto da mochila. */
export function LossForm({ resellerId, products }: { resellerId: string; products: { productId: string; name: string; quantity: number; transfer: number }[] }) {
  const panelSaved = useEditPanel();
  const { key } = useRequestKey();
  const [productId, setProductId] = useState(products[0]?.productId ?? "");
  const [type, setType] = useState<Type>("DAMAGED");
  const [quantity, setQuantity] = useState("1");
  const [charge, setCharge] = useState<"" | "RESELLER" | "STORE">("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const product = products.find((p) => p.productId === productId);
  const units = Number(quantity) || 0;

  function submit() {
    if (!charge) return setError("Escolha quem fica com o prejuízo.");
    setError(undefined);
    startTransition(async () => {
      const result = await registerLossAction(resellerId, { productId, type, quantity: Number(quantity), chargeReseller: charge === "RESELLER", reason }, key);
      setError(result.error);
      if (result.success) panelSaved?.({ message: result.success });
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="loss-product">Produto</Label>
        <Select id="loss-product" value={productId} onChange={(e) => setProductId(e.target.value)}>
          {products.map((p) => (
            <option key={p.productId} value={p.productId}>
              {p.name} ({p.quantity} na mochila)
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="loss-type">O que aconteceu</Label>
          <Select id="loss-type" value={type} onChange={(e) => setType(e.target.value as Type)}>
            <option value="DAMAGED">Danificado</option>
            <option value="LOST">Perdido</option>
            <option value="THEFT">Furto ou roubo</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="loss-quantity">Quantidade</Label>
          <Input id="loss-quantity" type="number" min={1} max={product?.quantity} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="loss-charge">Quem fica com o prejuízo</Label>
        <Select id="loss-charge" value={charge} onChange={(e) => setCharge(e.target.value as typeof charge)}>
          <option value="">Escolha</option>
          <option value="STORE">A loja</option>
          <option value="RESELLER">Ele paga o repasse ({formatBRL(units * (product?.transfer ?? 0))})</option>
        </Select>
      </div>
      <div>
        <Label htmlFor="loss-reason">Explique o que aconteceu</Label>
        <Input id="loss-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-12" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : "Registrar perda"}
      </Button>
    </div>
  );
}
