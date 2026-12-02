"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { resellerSchema, type ResellerInput } from "@/lib/validations/display";
import { createResellerAction, updateResellerAction } from "./actions";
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
      if (result?.success) setSuccess(result.success);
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
        <div>
          <Label htmlFor="addressStreet">Endereço</Label>
          <Input id="addressStreet" {...register("addressStreet")} />
        </div>
        <div>
          <Label htmlFor="addressCity">Cidade</Label>
          <Input id="addressCity" {...register("addressCity")} />
        </div>
      </div>

      <p className="mb-4 max-w-xl text-xs text-text-muted">
        O ganho do revendedor é a diferença entre o preço de venda e o repasse à loja de cada produto — os dois
        valores ficam na tabela de preços (padrão) e na tabela deste revendedor, mais abaixo.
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
