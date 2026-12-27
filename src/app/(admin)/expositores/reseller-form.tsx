"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { resellerSchema, type ResellerInput } from "@/lib/validations/display";
import { createResellerAction, updateResellerAction } from "./actions";
import { useEditPanel } from "./edit-panel";
import { RESELLER_STATUS_LABELS } from "./labels";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { FormBanner } from "@/components/ui/form-banner";

export function ResellerForm({
  resellerId,
  defaultValues,
}: {
  resellerId?: string;
  defaultValues?: Partial<ResellerInput>;
}) {
  const panelSaved = useEditPanel();
  const [serverError, setServerError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResellerInput>({
    resolver: zodResolver(resellerSchema),
    defaultValues: {
      status: "PROSPECT",
      ...defaultValues,
    },
  });

  const onSubmit = (data: ResellerInput) => {
    setServerError(undefined);
    setSuccess(undefined);
    startTransition(async () => {
      const result = resellerId
        ? await updateResellerAction(resellerId, data)
        : await createResellerAction(data);
      if (result?.error) setServerError(result.error);
      if (result?.success) {
        setSuccess(result.success);
        panelSaved?.({ message: result.success });
      }
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <FormBanner message={serverError} variant="error" />
      <FormBanner message={success} variant="success" />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Label htmlFor="name">Nome do ponto / revendedor</Label>
          <Input id="name" placeholder="Ex.: Supermercado Bom Preço" {...register("name")} />
          <FieldError message={errors.name?.message} />
        </div>
        <div>
          <Label htmlFor="status">Situação</Label>
          <Select id="status" {...register("status")}>
            {Object.entries(RESELLER_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="document">CPF / CNPJ</Label>
          <Input id="document" {...register("document")} />
        </div>
        <div>
          <Label htmlFor="contactName">Responsável</Label>
          <Input id="contactName" placeholder="Quem você procura lá" {...register("contactName")} />
        </div>
        <div>
          <Label htmlFor="phone">WhatsApp / telefone</Label>
          <Input id="phone" {...register("phone")} />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="email">E-mail</Label>
          <Input id="email" type="email" {...register("email")} />
          <FieldError message={errors.email?.message} />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-6">
        <div className="sm:col-span-3">
          <Label htmlFor="addressStreet">Endereço comercial (rua)</Label>
          <Input id="addressStreet" placeholder="Ex.: Rua das Flores" {...register("addressStreet")} />
        </div>
        <div>
          <Label htmlFor="addressNumber">Número</Label>
          <Input id="addressNumber" {...register("addressNumber")} />
        </div>
        <div>
          <Label htmlFor="addressCity">Cidade</Label>
          <Input id="addressCity" {...register("addressCity")} />
        </div>
        <div>
          <Label htmlFor="addressState">UF</Label>
          <Input id="addressState" maxLength={2} placeholder="SP" {...register("addressState")} />
          <FieldError message={errors.addressState?.message} />
        </div>
      </div>
      <p className="-mt-2 mb-4 text-xs text-text-secondary">
        Só o endereço comercial do ponto é usado para colocá-lo no mapa da rede (OpenStreetMap).
      </p>

      <p className="mb-4 max-w-xl text-xs text-text-secondary">
        O ganho do revendedor é a diferença entre o preço de venda e o repasse à loja de cada produto — os dois
        valores ficam na tabela de preços (padrão) e na tabela deste revendedor.
      </p>

      <div className="mb-6">
        <Label htmlFor="notes">Observações</Label>
        <Textarea
          id="notes"
          rows={3}
          placeholder="Combinados, dia de visita, histórico da negociação..."
          {...register("notes")}
        />
      </div>

      <Button type="submit" variant="brand" fullWidth={false} disabled={isPending}>
        {isPending ? "Salvando..." : "Salvar revendedor"}
      </Button>
    </form>
  );
}
